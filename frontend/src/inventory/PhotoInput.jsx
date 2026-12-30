import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import './photo.css';

const maxSide = 1500;
const maxBytes = 1_500_000;

function isMobileBrowser() {
  if (typeof navigator === 'undefined') return false;
  return /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
    Boolean(window.matchMedia?.('(pointer: coarse)').matches);
}

export async function compress(source, width, height) {
  if (!width || !height) throw new Error('The image is empty.');
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { alpha: false });
  let scale = Math.min(1, maxSide / Math.max(width, height));

  while (scale > 0.1) {
    canvas.width = Math.max(1, Math.round(width * scale));
    canvas.height = Math.max(1, Math.round(height * scale));
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(source, 0, 0, canvas.width, canvas.height);

    for (const quality of [0.85, 0.65, 0.45]) {
      const jpeg = canvas.toDataURL('image/jpeg', quality);
      if (jpeg.startsWith('data:image/jpeg;base64,') && jpeg.length <= maxBytes) return jpeg;
    }
    scale *= 0.75;
  }

  throw new Error('The image could not be compressed.');
}

export async function compressFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    return await compress(image, image.naturalWidth, image.naturalHeight);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export default function PhotoInput({ value = '', onChange, loading = false }) {
  const [camera, setCamera] = useState(false);
  const [ready, setReady] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const video = useRef(null);
  const pendingStream = useRef(null);
  const mounted = useRef(false);
  const useNativeCamera = isMobileBrowser() || !navigator.mediaDevices?.getUserMedia;

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      pendingStream.current?.getTracks().forEach((track) => track.stop());
      pendingStream.current = null;
    };
  }, []);

  useEffect(() => {
    if (!camera) return;
    let stream = pendingStream.current;
    pendingStream.current = null;
    let stopped = false;

    async function start() {
      try {
        if (!stream) {
          stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: { ideal: 'environment' } },
            audio: false,
          });
        }
        if (stopped) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (video.current) {
          video.current.srcObject = stream;
          video.current.setAttribute('playsinline', '');
          await video.current.play();
          if (!stopped) setReady(true);
        }
      } catch {
        if (!stopped) {
          setStatus('Camera access is unavailable. Use Choose file to upload a photo.');
          setCamera(false);
        }
      }
    }

    start();
    return () => {
      stopped = true;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [camera]);

  async function openCamera() {
    setStatus('');
    setReady(false);
    try {
      // Request stream synchronously inside the user tap gesture for mobile Chrome/Safari.
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' } },
        audio: false,
      });
      if (!mounted.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      pendingStream.current = stream;
      setCamera(true);
    } catch {
      if (mounted.current) {
        setStatus('Camera access is unavailable. Use Choose file to upload a photo.');
        setCamera(false);
      }
    }
  }

  async function setPhoto(getImage) {
    setBusy(true);
    setStatus('');
    try {
      const jpeg = await getImage();
      if (mounted.current) {
        onChange(jpeg);
        setCamera(false);
        setStatus('Photo attached.');
      }
    } catch {
      if (mounted.current) setStatus('This image could not be read. Try another photo.');
    } finally {
      if (mounted.current) setBusy(false);
    }
  }

  function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setPhoto(() => compressFile(file));
  }

  function capture() {
    const source = video.current;
    if (source) setPhoto(() => compress(source, source.videoWidth, source.videoHeight));
  }

  return (
    <fieldset className="trade-photo">
      <legend>Trade reference photo</legend>
      <p className="trade-photo-prompt">
        Take or attach a photo of the trade for reference storage and historic cost tracking.
      </p>
      {loading && !value && !camera && <p role="status">Loading saved photo…</p>}
      {value && !camera && <img src={value} alt="Trade reference" />}
      {camera && <video ref={video} autoPlay muted playsInline aria-label="Trade photo camera preview" />}
      <div className="trade-photo-actions">
        {camera ? (
          <>
            <button type="button" className="trade-photo-primary" disabled={!ready || busy} onClick={capture}>
              <Icon name="camera" size={16} />
              Capture photo
            </button>
            <button type="button" disabled={busy} onClick={() => setCamera(false)}>Close camera</button>
          </>
        ) : useNativeCamera ? (
          <label className={`trade-photo-btn trade-photo-primary${busy ? ' is-disabled' : ''}`}>
            <Icon name="camera" size={16} />
            {value ? 'Retake photo' : 'Take photo'}
            <input
              type="file"
              accept="image/*"
              capture="environment"
              className="trade-photo-input"
              disabled={busy}
              onChange={upload}
            />
          </label>
        ) : (
          <button type="button" className="trade-photo-primary" disabled={busy} onClick={openCamera}>
            <Icon name="camera" size={16} />
            {value ? 'Retake photo' : 'Take photo'}
          </button>
        )}
        <label className={`trade-photo-btn${busy ? ' is-disabled' : ''}`}>
          <Icon name="upload" size={15} />
          {value ? 'Replace file' : 'Choose file'}
          <input
            type="file"
            accept="image/*"
            className="trade-photo-input"
            disabled={busy}
            onChange={upload}
          />
        </label>
        {value && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              onChange('');
              setStatus('Photo removed.');
            }}
          >
            Remove
          </button>
        )}
      </div>
      {(busy || status) ? (
        <p role="status">{busy ? 'Processing photo…' : status}</p>
      ) : value ? (
        <p className="trade-photo-saved">Reference photo ready — saved with this trade for historic tracking.</p>
      ) : null}
    </fieldset>
  );
}
