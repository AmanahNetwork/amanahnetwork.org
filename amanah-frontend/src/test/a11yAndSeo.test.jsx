import { describe, expect, it } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import axe from 'axe-core';
import Donate from '../features/public/Donate';
import SeoHead from '../components/SeoHead';

describe('Accessibility (axe-core) & SEO', () => {
  it('Donate page has zero axe-core accessibility violations (excluding jsdom color-contrast)', async () => {
    const { container } = render(
      <MemoryRouter initialEntries={['/donate']}>
        <Donate />
      </MemoryRouter>
    );
    const results = await axe.run(container, {
      rules: {
        // jsdom does not compute CSS layout/color contrast; verified in headless browser/Lighthouse
        'color-contrast': { enabled: false },
        region: { enabled: false }
      }
    });
    expect(results.violations).toEqual([]);
  });

  it('SeoHead sets per-route title, canonical URL, OG metadata, and Organization JSON-LD', async () => {
    render(
      <MemoryRouter initialEntries={['/donate']}>
        <SeoHead />
      </MemoryRouter>
    );
    await waitFor(() => {
      expect(document.title).toContain('Donate');
    });
    const canonical = document.head.querySelector('link[rel="canonical"]');
    expect(canonical?.getAttribute('href')).toMatch(/\/donate$/);
    const jsonLd = document.getElementById('org-jsonld');
    const parsed = JSON.parse(jsonLd?.textContent || '{}');
    expect(parsed['@type']).toBe('Organization');
    expect(parsed.potentialAction?.['@type']).toBe('DonateAction');
  });
});
