import { phone } from './phone';

// How many jobs people finish a day, and nothing about the people (docs/release-1.md, p20). Each is one request for
// /count.txt with the job's name; our server's log keeps the time and that name, with no address, browser or cookie, as
// privacy/index.html says. public/count.txt says the same to anyone who opens it.

const counted = new Set<string>();

/** Counts `name` once for each opened picture, however often the job is redone; 'open' is a new picture. */
export function count(name: string): void {
  if (phone) return;
  if (name === 'open') counted.clear();
  if (counted.has(name)) return;
  counted.add(name);
  // Only the built site counts, and not for our own checks, which drive the browser by script.
  if (!import.meta.env.PROD || navigator.webdriver) return;
  send(name).catch(() => {}); // Offline or blocked: the job is done either way.
}

/** Async, so a blocker whose fetch throws at once is a rejection like any other. */
async function send(name: string): Promise<void> {
  await fetch(`/count.txt?${name}`, {
    method: 'HEAD', cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', keepalive: true,
  });
}
