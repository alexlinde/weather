import { ScrollViewStyleReset, useServerDocumentContext } from 'expo-router/html';
import { palette } from '../shared/theme/tokens';
import { APPEARANCE_STORAGE_KEY } from '../shared/theme/appearance.store';

// This file is web-only and used to configure the root HTML for every
// web page during static rendering.
// The contents of this function only run in Node.js environments and
// do not have access to the DOM or browser APIs.
export default function Root({ children }: { children: React.ReactNode }) {
  // expo-router 58: the root HTML must render the server document context, or the
  // exported page has no bundle <script> tags and never hydrates.
  const { htmlAttributes, bodyAttributes, headNodes, bodyNodes } = useServerDocumentContext();
  return (
    <html lang="en" {...htmlAttributes}>
      <head>
        <meta charSet="utf-8" />
        <meta httpEquiv="X-UA-Compatible" content="IE=edge" />
        <meta name="viewport" content="width=device-width, initial-scale=1, shrink-to-fit=no" />

        {/* 
          Disable body scrolling on web. This makes ScrollView components work closer to how they do on native. 
          However, body scrolling is often nice to have for mobile web. If you want to enable it, remove this line.
        */}
        <ScrollViewStyleReset />

        {/* Apply the saved Appearance (or the OS scheme) before first paint: no flash of the wrong theme. */}
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <style dangerouslySetInnerHTML={{ __html: responsiveBackground }} />
        <title>Wx · Weather &amp; Radar</title>
        <meta name="description" content="Weather, radar and forecasts" />
        <meta name="apple-mobile-web-app-title" content="Wx" />
        <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
        {headNodes}
      </head>
      <body {...bodyAttributes}>
        {children}
        {bodyNodes}
      </body>
    </html>
  );
}

// Mirrors shared/theme/appearance.ts `resolveScheme` (runs before the bundle loads).
const themeScript = `(function(){try{
var m='system';var raw=localStorage.getItem(${JSON.stringify(APPEARANCE_STORAGE_KEY)});
if(raw){var p=JSON.parse(raw);if(p&&p.state&&p.state.mode)m=p.state.mode;}
var dark=m==='dark'||(m!=='light'&&window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches);
if(dark)document.documentElement.classList.add('dark');
document.documentElement.style.colorScheme=dark?'dark':'light';
}catch(e){}})();`;

const responsiveBackground = `
html, body, #root {
  height: 100%;
}
body {
  background-color: ${palette.light.bg};
}
html.dark body {
  background-color: ${palette.dark.bg};
}`;
