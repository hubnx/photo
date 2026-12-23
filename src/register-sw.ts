import { phone } from './core/phone';

if (!phone && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch((error) => {
    console.error('photo.service-worker-registration-failed', error);
  });
}
