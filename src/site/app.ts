// Move the card itself so reading and keyboard order follow what is on screen.
const android = document.querySelector('[data-android]');
if (android && /Android.*Mobile/i.test(navigator.userAgent)) android.parentElement!.prepend(android);
