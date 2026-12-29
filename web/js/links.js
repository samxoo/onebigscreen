/**
 * Finds the video in anything people paste: a YouTube link of any kind, or just the id.
 * @returns {{ video: string, position: number } | null}
 */
export function parseYoutube(text) {
  const id = /^[\w-]{11}$/;
  const pasted = text.trim();
  if (id.test(pasted)) return { video: pasted, position: 0 };
  let url;
  try {
    url = new URL(/^https?:\/\//i.test(pasted) ? pasted : `https://${pasted}`);
  } catch {
    return null;
  }
  const host = url.hostname.replace(/^(www|m|music)\./, '');
  const parts = url.pathname.split('/').filter(Boolean);
  let video;
  if (host === 'youtu.be') {
    video = parts[0];
  } else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const inPath = ['shorts', 'embed', 'live', 'v'].includes(parts[0]);
    video = inPath ? parts[1] : url.searchParams.get('v');
  }
  if (!video || !id.test(video)) return null;
  return { video, position: parseTime(url.searchParams.get('t') ?? url.searchParams.get('start')) };
}

/** Seconds from `90`, `90s` or `1h2m3s`. */
function parseTime(text) {
  const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(text ?? '');
  if (!match) return 0;
  const [hours, minutes, seconds] = match.slice(1).map((part) => Number(part ?? 0));
  return hours * 3600 + minutes * 60 + seconds;
}
