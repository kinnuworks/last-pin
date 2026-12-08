// ?record=1 slows the key transitions down 1.5x for screen recordings.
if (new URLSearchParams(location.search).get('record') === '1')
  document.documentElement.style.setProperty('--slow', '1.5');
