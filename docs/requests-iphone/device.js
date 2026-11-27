const viewport = document.querySelector('.viewport');
const app = viewport.querySelector('iframe');

// Keep the app's smallest supported layout usable inside the physical bezel.
function sizeScreen() {
  const width = viewport.clientWidth;
  const height = viewport.clientHeight;
  if (!width || !height) return;
  const scale = Math.min(1, width / 320);
  app.style.width = Math.round(width / scale) + 'px';
  app.style.height = Math.ceil(height / scale) + 'px';
  app.style.transform = 'scale(' + scale + ')';
}
new ResizeObserver(sizeScreen).observe(viewport);
sizeScreen();

let observer;
function followTheme() {
  observer?.disconnect();
  const root = app.contentDocument?.documentElement;
  if (!root) return;
  const syncAppearance = () => {
    const dark = root.dataset.theme === 'dark';
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    document.querySelector('meta[name="theme-color"]').content = dark ? '#232b2c' : '#e8e9e5';
  };
  syncAppearance();
  observer = new MutationObserver(syncAppearance);
  observer.observe(root, {attributes: true, attributeFilter: ['data-theme']});
}
app.addEventListener('load', followTheme);
followTheme();
