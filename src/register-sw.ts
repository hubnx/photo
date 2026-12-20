export {};

if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((error) => {
    console.error('photo.service-worker-registration-failed', error);
  });
}
