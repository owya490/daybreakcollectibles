import { useState } from 'react';
import Icon from '../components/Icon';
import { itemPhotoUrl } from '../data/itemPhotos';
import { compressFile } from './PhotoInput';

export const MAX_PHOTOS = 6;

/** `photos` holds saved storage paths, and new pictures as JPEG data URLs until the item is saved. */
export const photoSrc = (photo) => (photo.startsWith('data:') ? photo : itemPhotoUrl(photo));

/** Photos of the item itself. The first one is the main picture on the shop. */
export default function ItemPhotos({ photos, onChange }) {
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const room = MAX_PHOTOS - photos.length;

  async function add(event) {
    const chosen = [...event.target.files];
    event.target.value = '';
    if (!chosen.length) return;
    setBusy(true);
    setStatus('');
    const added = [];
    let unreadable = 0;
    for (const file of chosen.slice(0, room)) {
      try {
        added.push(await compressFile(file));
      } catch {
        unreadable += 1;
      }
    }
    onChange([...photos, ...added]);
    setBusy(false);
    if (unreadable) setStatus(`${unreadable} ${unreadable === 1 ? 'photo' : 'photos'} could not be read. Try a JPEG or PNG.`);
    else if (chosen.length > room) setStatus(`Only ${MAX_PHOTOS} photos fit, so the rest were left out.`);
  }

  return (
    <fieldset className="trade-photo item-photos">
      <legend>Photos</legend>
      <p className="trade-photo-prompt">Shown on the shop. The first photo is the main one.</p>
      {photos.length > 0 && (
        <ul>
          {photos.map((photo, index) => (
            <li key={photo}>
              <img src={photoSrc(photo)} alt={`Photo ${index + 1}`} />
              <div className="trade-photo-actions">
                {index > 0 && (
                  <button type="button" aria-label={`Make photo ${index + 1} the main photo`} onClick={() => onChange([photo, ...photos.filter((p) => p !== photo)])}>
                    Make main
                  </button>
                )}
                <button type="button" aria-label={`Remove photo ${index + 1}`} onClick={() => onChange(photos.filter((p) => p !== photo))}>
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {room > 0 && (
        <div className="trade-photo-actions">
          <label className={`trade-photo-btn trade-photo-primary${busy ? ' is-disabled' : ''}`}>
            <Icon name="camera" size={16} />
            {busy ? 'Adding…' : 'Add photos'}
            <input type="file" accept="image/*" multiple className="trade-photo-input" disabled={busy} onChange={add} />
          </label>
        </div>
      )}
      {status && <p role="status">{status}</p>}
    </fieldset>
  );
}
