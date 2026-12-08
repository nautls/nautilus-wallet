// Runs before first paint: the app's own color mode only lands once its bundle has loaded.
const mode = new URLSearchParams(location.search).get("colorMode");
if (mode === "dark" || mode === "light") document.documentElement.classList.add(mode);
