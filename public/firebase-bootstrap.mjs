try {
  const { api } = await import('./firebase-store.mjs');
  window.bookkeepingApi = api;
  await import('./app.js');
} catch (error) {
  document.body.classList.remove('auth-checking');
  const banner = document.querySelector('#connectionBanner');
  banner.textContent = `Firebase 載入失敗：${error.message}`;
  banner.hidden = false;
}
