const PROBLEMS = {
  413: 'That file is too large for this server.',
  415: 'That kind of file cannot be shown.',
};
/** Photos are made this large at most before they are sent to every screen. */
const PHOTO_SIDE = 3840;

/**
 * Turns a photo into something that can be drawn, the right way up.
 * @param {File} file
 */
export async function decode(file) {
  const picture = new Image();
  picture.src = URL.createObjectURL(file);
  try {
    await picture.decode();
  } catch {
    throw new Error('That photo could not be read.');
  } finally {
    URL.revokeObjectURL(picture.src);
  }
  return picture;
}

/** Phones take photos with far more pixels than all screens have together. */
export async function shrink(file) {
  const picture = await decode(file);
  const scale = Math.min(1, PHOTO_SIDE / Math.max(picture.width, picture.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(picture.width * scale);
  canvas.height = Math.round(picture.height * scale);
  canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.88));
}

/**
 * Sends a file to the server and returns the id it can be shown with.
 *
 * @param {Blob} file
 * @param {(share: number) => void} onProgress is told how much has been sent, from 0 to 1
 * @returns {Promise<string>}
 */
export function upload(file, onProgress) {
  return new Promise((resolve, reject) => {
    // `fetch` cannot report any progress.
    const request = new XMLHttpRequest();
    request.open('PUT', '/api/media');
    request.setRequestHeader('Content-Type', file.type);
    request.upload.onprogress = ({ loaded, total }) => onProgress(loaded / total);
    request.onload = () => {
      if (request.status === 200) {
        resolve(JSON.parse(request.responseText).id);
      } else {
        reject(new Error(PROBLEMS[request.status] ?? 'The server did not take that file.'));
      }
    };
    request.onerror = () => reject(new Error('The connection broke while sending.'));
    request.send(file);
  });
}
