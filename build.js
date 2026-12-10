/* Build a single-file, AirDrop-friendly HTML version. */
'use strict';

const fs = require('fs');
const path = require('path');

const root = __dirname;
const read = (file) => fs.readFileSync(path.join(root, file), 'utf8');

function fontData(file) {
  return 'data:font/ttf;base64,' + fs.readFileSync(path.join(root, 'fonts', file)).toString('base64');
}

let html = read('index.html');
let css = read('styles.css');
const js = ['poker.js', 'game.js', 'bots.js', 'audio.js', 'app.js']
  .map((file) => '/* ' + file + ' */\n' + read(file))
  .join('\n\n');

css = css
  .replace(/url\("fonts\/PixelifySans-Regular\.ttf"\)/g, 'url("' + fontData('PixelifySans-Regular.ttf') + '")')
  .replace(/url\("fonts\/PixelifySans-Bold\.ttf"\)/g, 'url("' + fontData('PixelifySans-Bold.ttf') + '")')
  .replace(/url\("fonts\/VT323-Regular\.ttf"\)/g, 'url("' + fontData('VT323-Regular.ttf') + '")');

html = html
  .replace(/\s*<link rel="manifest"[^>]*>\n/g, '')
  .replace(/\s*<link rel="icon"[^>]*>\n/g, '')
  .replace(/\s*<link rel="apple-touch-icon"[^>]*>\n/g, '')
  .replace(/  <link rel="stylesheet" href="styles\.css(?:\?[^"]*)?">/, function () { return '  <style>\n' + css + '\n  </style>'; })
  .replace(/\s*<script src="(?:poker|game|bots|audio|app)\.js(?:\?[^"]*)?"><\/script>/g, '')
  .replace('</body>', function () { return '  <script>\n' + js + '\n  </script>\n</body>'; });

fs.mkdirSync(path.join(root, 'dist'), { recursive: true });
fs.writeFileSync(path.join(root, 'dist', 'holdem-trainer.html'), html);
console.log('Wrote dist/holdem-trainer.html (' + Math.round(html.length / 1024) + ' KB)');
