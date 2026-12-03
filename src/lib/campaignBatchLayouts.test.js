import assert from 'node:assert/strict';
import test from 'node:test';
import sharp from 'sharp';
import { CAMPAIGN_LAYOUTS, renderCampaignSlide } from './campaignBatchLayouts.js';

test('campaign layouts render at their output dimensions and reject overflow', async () => {
  const image = await sharp({ create: { width: 120, height: 90, channels: 3, background: '#113355' } }).png().toBuffer();
  const input = {
    brand: { foreground: '#FFFFFF', background: '#100F14', accent: '#E7D3A9', highlight: '#FC3CA5', font: 'sans-serif' },
    slide: { headline: 'Make room for better work', detail: 'One place to organize your work.', cta: 'Explore Workspace' },
    photo: image,
    logo: image,
  };
  assert.equal(Object.keys(CAMPAIGN_LAYOUTS).length, 8);
  assert.equal(CAMPAIGN_LAYOUTS['instagram-carousel'].pages, 6);
  for (const [format, layout] of Object.entries(CAMPAIGN_LAYOUTS)) {
    const rendered = await renderCampaignSlide({ ...input, format });
    const { width, height } = await sharp(rendered).metadata();
    assert.deepEqual([width, height], [layout.width, layout.height]);
  }
  await assert.rejects(renderCampaignSlide({
    ...input, format: 'instagram-static', slide: { ...input.slide, headline: 'TooLong'.repeat(20) },
  }), /Shorten the text/);
});
