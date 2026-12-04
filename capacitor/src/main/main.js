import App from './app.js'
// A TV, by the same test as support.js uses for the remote's keys: the page is sized for a sofa (css.css :root.tv), also on a TV
// that does not say it has no pointer.
if (/TV|Leanback|AFT/i.test(navigator.userAgent)) document.documentElement.classList.add('tv')
new App()
