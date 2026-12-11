(() => {
  // Present navigator as an iPad Mini only inside the downgrade chain; ordinary sign-in, Cloud
  // Shell and OAuth sessions keep the real environment.
  // window.innerWidth / innerHeight are left alone: changing them makes Google's Closure layout
  // repaint and resets the page.
  if (!(
    /[?&]idv_xdevice=1(&|$)/.test(location.search) ||
    location.pathname.startsWith("/uplevelingstep/") ||
    location.pathname.startsWith("/devicephoneverification/")
  )) {
    return;
  }
  const IPAD_MINI_UA = "Mozilla/5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1";
  Object.defineProperty(navigator, 'userAgent', { get: () => IPAD_MINI_UA, configurable: true });
  Object.defineProperty(navigator, 'appVersion', { get: () => "5.0 (iPad; CPU OS 16_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.6 Mobile/15E148 Safari/604.1", configurable: true });
  Object.defineProperty(navigator, 'platform', { get: () => 'iPad', configurable: true });
  Object.defineProperty(navigator, 'vendor', { get: () => 'Apple Computer, Inc.', configurable: true });
  Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5, configurable: true });
  Object.defineProperty(navigator, 'userAgentData', { get: () => undefined, configurable: true });
})();
