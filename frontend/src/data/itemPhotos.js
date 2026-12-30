// Item photos live in a public Supabase bucket, so the shop and the inventory link to them directly.
const env = import.meta.env || {};
const custom = env.VITE_ONLINE_STORE_URL;
const FUNCTIONS = custom && custom !== 'off' ? custom : 'https://mnoofbxcmnzddnuyvrtr.supabase.co/functions/v1';
const BUCKET = FUNCTIONS.replace(/\/functions\/v1\/?$/, '/storage/v1/object/public/item-photos/');

export const itemPhotoUrl = (path) => BUCKET + path;
