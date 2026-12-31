import jsQR from 'jsqr';

// What the phone or computer itself offers: installing the app, keeping its
// storage, and fetching new versions.

export function thisDevice(win = window) {
  const ua = win.navigator.userAgent;
  let offer = null;
  let tell = () => {};
  win.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e; tell(); });
  const ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && win.navigator.maxTouchPoints > 1);
  return {
    // iPads call themselves Macs, but Macs have no touch screen.
    ios,
    touch: win.navigator.maxTouchPoints > 0,
    shrink: (file) => shrink(file, win),
    copy: (text) => win.navigator.clipboard.writeText(text),
    save: (name, bytes) => save(name, bytes, win, ios),
    scan: (video, found) => scan(video, found, win),
    installed: win.navigator.standalone === true || win.matchMedia('(display-mode: standalone)').matches,
    onOffer(fn) { tell = fn; if (offer) fn(); },
    async install() { await offer?.prompt(); },
    // Used on this device only: nothing here saves or sends it.
    locate: () => new Promise((ok, no) => {
      win.navigator.geolocation.getCurrentPosition(
        ({ coords }) => ok({ lat: coords.latitude, lng: coords.longitude, accuracy: coords.accuracy }), no,
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 },
      );
    }),
  };
}

// Hands a file to the person: the share sheet on an iPhone, where an
// installed app can't download, and a download everywhere else.
async function save(name, bytes, win, ios) {
  const file = new win.File([bytes], name, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  if (ios && win.navigator.canShare?.({ files: [file] })) { await win.navigator.share({ files: [file] }); return; }
  const url = win.URL.createObjectURL(file);
  const a = win.document.createElement('a');
  a.href = url; a.download = name;
  win.document.body.append(a); a.click(); a.remove();
  win.setTimeout(() => win.URL.revokeObjectURL(url), 60000);
}

// Reads QR codes from the camera into found(text), until the function it
// answers with is called or the video leaves the page. Pictures are looked at
// on this device and never kept or sent.
const LOOK = 640; // pixels across: plenty for a label, and quick on old phones
async function scan(video, found, win) {
  const stream = await win.navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 } } });
  let timer = null;
  const stop = () => { win.clearTimeout(timer); timer = null; stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; };
  const canvas = win.document.createElement('canvas');
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  const look = () => {
    if (!video.isConnected) { stop(); return; }
    timer = win.setTimeout(look, 150);
    if (!video.videoWidth) return;
    const scale = Math.min(1, LOOK / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale); canvas.height = Math.round(video.videoHeight * scale);
    pen.drawImage(video, 0, 0, canvas.width, canvas.height);
    const code = jsQR(pen.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height, { inversionAttempts: 'dontInvert' });
    if (code?.data) found(code.data);
  };
  try { video.srcObject = stream; await video.play(); } catch (e) { stop(); throw e; }
  look();
  return stop;
}

// Makes a photo small enough to send on weak signal: about 200 KB. Drawing it
// afresh also leaves behind what cameras hide in a photo, such as where it was
// taken. Fails if the file isn't a picture this device can open.
const SMALL = 250 * 1024;
const LIMIT = 1048576; // the photo store refuses anything larger
async function shrink(file, win) {
  const url = win.URL.createObjectURL(file);
  const canvas = win.document.createElement('canvas');
  try {
    const img = new win.Image();
    await new Promise((ok, no) => { img.onload = ok; img.onerror = () => no(new Error('Not a picture')); img.src = url; });
    let blob;
    for (const [side, quality] of [[1600, 0.8], [1600, 0.65], [1280, 0.65], [1024, 0.6]]) {
      const scale = Math.min(1, side / Math.max(img.naturalWidth, img.naturalHeight));
      canvas.width = Math.max(1, Math.round(img.naturalWidth * scale));
      canvas.height = Math.max(1, Math.round(img.naturalHeight * scale));
      const pen = canvas.getContext('2d');
      pen.fillStyle = '#FFF'; // see-through pictures would turn black
      pen.fillRect(0, 0, canvas.width, canvas.height);
      pen.drawImage(img, 0, 0, canvas.width, canvas.height);
      blob = await new Promise((ok) => { canvas.toBlob(ok, 'image/jpeg', quality); });
      if (blob && blob.size <= SMALL) break;
    }
    if (blob?.type !== 'image/jpeg' || blob.size > LIMIT) throw new Error('Could not shrink this picture');
    return await blob.arrayBuffer();
  } finally {
    win.URL.revokeObjectURL(url);
    canvas.width = 0; canvas.height = 0; // iPhones are slow to give this memory back
  }
}

// Asks the browser not to clear our storage when the device runs low.
export async function keepStorage(win = window) {
  try { await win.navigator.storage?.persist?.(); } catch { /* it decides for itself */ }
}

export function appUpdates(win = window) {
  let waiting = null;
  let tell = () => {};
  const sw = win.navigator.serviceWorker;
  // Not when opened as a file from a folder.
  if (sw && /^https?:$/.test(win.location.protocol)) {
    const ready = (worker) => { waiting = worker; tell(); };
    sw.register('sw.js', { updateViaCache: 'none' }).then((reg) => {
      if (reg.waiting && sw.controller) ready(reg.waiting);
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing;
        // No controller means this is the first visit, not an update.
        worker.addEventListener('statechange', () => { if (worker.state === 'installed' && sw.controller) ready(worker); });
      });
      win.document.addEventListener('visibilitychange', () => { if (!win.document.hidden) reg.update().catch(() => {}); });
    }).catch((e) => console.error('Could not keep a copy of the app', e));
  }
  return {
    onReady(fn) { tell = fn; if (waiting) fn(); },
    apply() {
      sw.addEventListener('controllerchange', () => win.location.reload(), { once: true });
      waiting.postMessage('update');
    },
  };
}
