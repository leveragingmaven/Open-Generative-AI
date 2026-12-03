import sharp from 'sharp';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFfmpeg } from './motion/native/ffmpeg.js';

export const CAMPAIGN_LAYOUTS = Object.freeze({
  'instagram-static': { platform: 'instagram', width: 1080, height: 1350, pages: 1 },
  'instagram-carousel': { platform: 'instagram', width: 1080, height: 1350, pages: 6 },
  'instagram-reel': { platform: 'instagram', width: 1080, height: 1920, pages: 1, motion: true },
  'instagram-story': { platform: 'instagram', width: 1080, height: 1920, pages: 1 },
  'pinterest-1': { platform: 'pinterest', width: 1000, height: 1500, pages: 1 },
  'pinterest-2': { platform: 'pinterest', width: 1000, height: 1500, pages: 1 },
  'pinterest-3': { platform: 'pinterest', width: 1000, height: 1500, pages: 1 },
  'facebook-post': { platform: 'facebook', width: 1200, height: 630, pages: 1 },
});

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };
const escape = value => value.replace(/[&<>"']/g, character => entities[character]);

function color(value) {
  if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error('Invalid brand color.');
  return value;
}

function textLines(text, maxColumns, maxRows) {
  const rows = [];
  let row = '';
  for (const word of text.trim().split(/\s+/u)) {
    if (word.length > maxColumns) throw artworkOverflow();
    if (row && row.length + word.length + 1 > maxColumns) {
      rows.push(row);
      row = '';
    }
    row = row ? `${row} ${word}` : word;
  }
  if (row) rows.push(row);
  if (rows.length > maxRows) throw artworkOverflow();
  return rows;
}

function artworkOverflow() {
  return Object.assign(new Error('Shorten the text to fit the layout.'), { code: 'artwork_text_overflow' });
}

export async function renderCampaignSlide({ format, brand, slide, photo, logo }) {
  const layout = CAMPAIGN_LAYOUTS[format];
  if (!layout) throw new Error('Unknown campaign format.');
  const { width, height } = layout;
  const wide = width > height;
  const tall = height === 1920;
  const x = wide ? 76 : 92;
  const top = tall ? 240 : wide ? 66 : 96;
  const photoWidth = wide ? 440 : width - x * 2;
  const photoHeight = wide ? 498 : tall ? 514 : height === 1500 ? 536 : 430;
  const photoX = wide ? width - x - photoWidth : x;
  const photoY = wide ? top : height - (tall ? 268 : 159) - photoHeight;
  const headline = textLines(slide.headline, wide ? 16 : 21, 3);
  const detail = textLines(slide.detail, wide ? 29 : 39, 3);
  const cta = textLines(slide.cta, wide ? 28 : 35, 1);
  const headlineSize = wide ? 49 : 64;
  const foreground = color(brand.foreground);
  const background = color(brand.background);
  const accent = color(brand.accent);
  const highlight = color(brand.highlight);
  if (!/^[\p{L}\p{N} -]{1,50}$/u.test(brand.font)) throw new Error('Invalid brand font.');
  const font = escape(brand.font);
  const copy = (lines, y, size, fill, weight = '400') => lines.map((line, index) =>
    `<text x="${x}" y="${y + index * Math.ceil(size * 1.14)}" fill="${fill}" font-size="${size}" font-weight="${weight}">${escape(line)}</text>`).join('');
  const baseline = top + (wide ? 131 : 181);
  const bodyY = baseline + (headline.length - 1) * Math.ceil(headlineSize * 1.14) + 55;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <rect width="100%" height="100%" fill="${background}"/>
    <rect x="${x}" y="${top + (wide ? 67 : 98)}" width="58" height="4" fill="${highlight}"/>
    <rect x="${photoX - 2}" y="${photoY - 2}" width="${photoWidth + 4}" height="${photoHeight + 4}" rx="3" fill="${accent}"/>
    <g font-family="${font}, sans-serif">
    ${copy(headline, baseline, headlineSize, foreground, '700')}
    ${copy(detail, bodyY, wide ? 25 : 32, accent)}
    ${copy(cta, wide ? height - 77 : photoY + photoHeight + 70, wide ? 23 : 29, foreground, '700')}
    </g></svg>`;
  const crop = await sharp(photo, { limitInputPixels: 32_000_000 }).rotate()
    .resize(photoWidth, photoHeight, { fit: 'cover', position: slide.crop || 'attention' }).png().toBuffer();
  const mark = await sharp(logo, { limitInputPixels: 16_000_000 }).rotate()
    .resize({ width: wide ? 154 : 204, height: wide ? 49 : 72, fit: 'inside' }).png().toBuffer({ resolveWithObject: true });
  const logoRightEdge = wide ? photoX - 38 : width - x;
  return sharp(Buffer.from(svg)).composite([
    { input: crop, left: photoX, top: photoY },
    { input: mark.data, left: brand.logoPosition === 'right' ? logoRightEdge - mark.info.width : x, top },
  ]).png().toBuffer();
}

export async function renderCampaignReel(image, { ffmpeg = process.env.CREATIVE_POSTER_FFMPEG || 'ffmpeg' } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'campaign-reel-'));
  try {
    const source = join(directory, 'source.png');
    const target = join(directory, 'reel.mp4');
    await writeFile(source, image);
    await runFfmpeg(ffmpeg, [
      '-hide_banner', '-loglevel', 'error', '-i', source,
      '-vf', "scale=2160:3840,zoompan=z='1+0.00045*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=144:s=1080x1920:fps=24",
      '-frames:v', '144', '-an', '-c:v', 'libx264', '-pix_fmt', 'yuv420p',
      '-preset', 'veryfast', '-movflags', '+faststart', target,
    ], { timeoutMs: 45_000 });
    return await readFile(target);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
