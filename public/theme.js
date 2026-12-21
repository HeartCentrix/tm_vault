// A same-origin, blocking script so even public routes and native controls
// use the right palette before the application bundle mounts.
(() => {
  const key = 'tm-theme';
  const media = window.matchMedia?.('(prefers-color-scheme: dark)');
  const subscribers = new Set();
  const root = document.documentElement;
  let choice;

  function apply() {
    const theme = choice === 'dark' || choice === 'light'
      ? choice : media?.matches ? 'dark' : 'light';
    root.dataset.theme = theme;
    root.style.colorScheme = theme;
    subscribers.forEach(listener => listener());
  }

  function read() {
    try { choice = localStorage.getItem(key); } catch { /* Session-only preference. */ }
    apply();
  }

  window.tmTheme = {
    current: () => root.dataset.theme,
    subscribe(listener) {
      subscribers.add(listener);
      return () => subscribers.delete(listener);
    },
    choose(value) {
      choice = value;
      try {
        if (value === 'system') localStorage.removeItem(key);
        else localStorage.setItem(key, value);
      } catch { /* The switch still works with storage disabled. */ }
      apply();
    },
  };

  media?.addEventListener?.('change', apply);
  window.addEventListener('storage', event => {
    if (event.key === key || event.key === null) read();
  });
  read();
})();
