import { useEffect, useRef, useState } from 'react';
import Icon from '../components/Icon';
import './scan.css';

export function splitLabel(sku) {
  const code = sku.trim();
  const label = /^TCGIMS:([^:]+):?(.*)$/i.exec(code);
  return { id: label?.[1], code: label ? label[2].trim() : code };
}

export function findSku(items, sku) {
  const { id, code } = splitLabel(sku);
  const matchById = id && items.find((item) => String(item.id) === id);
  if(matchById || !code) return matchById || undefined;
  const exact = items.find(item=>item.sku.toLowerCase()===code.toLowerCase());
  if(exact || !/^0+\d+$/.test(code)) return exact;
  return items.find(item=>item.sku===code.replace(/^0+(?=\d)/,''));
}

export async function createQrReader() {
  if (window.BarcodeDetector) {
    try {
      const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
      return async (video) => (await detector.detect(video))[0]?.rawValue;
    } catch {
      // Use the portable decoder if the native constructor is unavailable.
    }
  }

  const [{ BrowserQRCodeReader }, { NotFoundException, ChecksumException, FormatException }] = await Promise.all([
    import('@zxing/browser'),
    import('@zxing/library'),
  ]);
  const decoder = new BrowserQRCodeReader();
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('2d', { willReadFrequently: true });
  return (video) => {
    if (!video.videoWidth) return undefined;
    const ratio = Math.min(1, 1280 / video.videoWidth);
    const width = Math.round(video.videoWidth * ratio);
    const height = Math.round(video.videoHeight * ratio);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    context.drawImage(video, 0, 0, width, height);
    try {
      return decoder.decodeFromCanvas(canvas).getText();
    } catch (error) {
      if (error instanceof NotFoundException || error instanceof ChecksumException || error instanceof FormatException) return undefined;
      throw error;
    }
  };
}

export async function decodeQrFromFile(file) {
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();

    if (window.BarcodeDetector) {
      try {
        const detector = new window.BarcodeDetector({ formats: ['qr_code'] });
        const detected = (await detector.detect(image))[0]?.rawValue;
        if (detected) return detected;
      } catch {
        // Fall through to portable ZXing decoder.
      }
    }

    const [{ BrowserQRCodeReader }, { NotFoundException, ChecksumException, FormatException }] = await Promise.all([
      import('@zxing/browser'),
      import('@zxing/library'),
    ]);
    const decoder = new BrowserQRCodeReader();
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d', { willReadFrequently: true });

    for (const maxDim of [1400, 900, 2200]) {
      const ratio = Math.min(1, maxDim / Math.max(image.naturalWidth, image.naturalHeight));
      canvas.width = Math.max(1, Math.round(image.naturalWidth * ratio));
      canvas.height = Math.max(1, Math.round(image.naturalHeight * ratio));
      context.fillStyle = '#ffffff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      try {
        const text = decoder.decodeFromCanvas(canvas).getText();
        if (text) return text;
      } catch (error) {
        if (error instanceof NotFoundException || error instanceof ChecksumException || error instanceof FormatException) {
          continue;
        }
        throw error;
      }
    }
    return undefined;
  } finally {
    URL.revokeObjectURL(url);
  }
}

export function CameraPhotoScanButton({ onChange, disabled = false, label = 'Scan from camera photo' }) {
  return (
    <label className={`scan-photo-btn${disabled ? ' is-disabled' : ''}`}>
      <Icon name="camera" size={16} />
      {disabled ? 'Reading QR…' : label}
      <input
        type="file"
        accept="image/*"
        capture="environment"
        className="scan-photo-input"
        disabled={disabled}
        onChange={onChange}
      />
    </label>
  );
}

export function useQrCamera(onCode, setMessage, skuInput) {
  const [camera, setCamera] = useState(false);
  const [decodingPhoto, setDecodingPhoto] = useState(false);
  const video = useRef(null);
  const pendingStream = useRef(null);
  const callbacks = useRef({ onCode, setMessage });
  const lastCode = useRef('');
  callbacks.current = { onCode, setMessage };
  const insecureContext = typeof window !== 'undefined' && window.isSecureContext === false;

  useEffect(() => () => {
    pendingStream.current?.getTracks().forEach((track) => track.stop());
    pendingStream.current = null;
  }, []);

  useEffect(() => {
    if (!camera) return;
    let stream = pendingStream.current;
    pendingStream.current = null;
    let frame;
    let stopped = false;

    async function start() {
      try {
        const [detect, mediaStream] = await Promise.all([
          createQrReader(),
          stream
            ? Promise.resolve(stream)
            : navigator.mediaDevices.getUserMedia({
                video: { facingMode: { ideal: 'environment' } },
                audio: false,
              }),
        ]);
        stream = mediaStream;
        if (stopped) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        if (video.current) {
          video.current.srcObject = stream;
          video.current.setAttribute('playsinline', '');
          await video.current.play();
        }

        async function read() {
          if (stopped) return;
          try {
            const code = video.current ? await detect(video.current) : undefined;
            if (stopped) return;
            if (!code) lastCode.current = '';
            if (code && code !== lastCode.current) {
              lastCode.current = code;
              callbacks.current.setMessage('');
              setCamera(false);
              callbacks.current.onCode(code);
              return;
            }
            frame = window.setTimeout(read, 150);
          } catch {
            if (!stopped) {
              callbacks.current.setMessage('The camera could not read QR codes. Try Scan from camera photo or enter the SKU.');
              setCamera(false);
            }
          }
        }

        frame = window.setTimeout(read, 150);
      } catch {
        if (!stopped) {
          callbacks.current.setMessage('Camera access is unavailable. Try Scan from camera photo or enter the SKU.');
          setCamera(false);
        }
      }
    }

    start();
    return () => {
      stopped = true;
      window.clearTimeout(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [camera]);

  async function openCamera({ skipPrevious = false } = {}) {
    if (!skipPrevious) lastCode.current = '';
    if (navigator.mediaDevices?.getUserMedia) {
      setMessage('');
      try {
        // Call getUserMedia directly inside the user tap gesture for mobile Chrome/Safari.
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        });
        pendingStream.current = stream;
        setCamera(true);
      } catch {
        setMessage('Camera access was blocked or unavailable. Try Scan from camera photo or enter the SKU.');
        setCamera(false);
      }
    } else if (insecureContext) {
      setMessage('Live camera preview requires HTTPS on mobile Chrome. Tap "Scan from camera photo" to scan with your rear camera.');
    } else {
      setMessage('Live camera scanning is unavailable in this browser. Tap "Scan from camera photo" or enter the SKU.');
      skuInput.current?.focus();
    }
  }

  async function scanPhotoFile(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setDecodingPhoto(true);
    setMessage('');
    try {
      const code = await decodeQrFromFile(file);
      if (code) {
        lastCode.current = code;
        setCamera(false);
        callbacks.current.onCode(code);
      } else {
        setMessage('No QR code was found in that photo. Try moving closer in good light.');
      }
    } catch {
      setMessage('Could not read that photo. Try another shot or enter the SKU.');
    } finally {
      setDecodingPhoto(false);
    }
  }

  function closeCamera() {
    setCamera(false);
  }

  function toggleCamera() {
    if (camera) closeCamera();
    else openCamera();
  }

  return { camera, video, toggleCamera, openCamera, closeCamera, scanPhotoFile, decodingPhoto, insecureContext };
}
