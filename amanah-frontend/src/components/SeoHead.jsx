import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import orgConfig from '../config/orgConfig';

/** @type {Record<string, { title: string; description: string }>} */
const ROUTE_META = {
  '/': {
    title: orgConfig.name,
    description: orgConfig.tagline || 'Transparent community-driven aid and sponsorship platform.'
  },
  '/donate': {
    title: `Donate | ${orgConfig.name}`,
    description: `Support ${orgConfig.name} transparently via OTP-verified checkout.`
  },
  '/request-aid': {
    title: `Request Aid | ${orgConfig.name}`,
    description: `Submit an aid allocation proposal to ${orgConfig.name}.`
  },
  '/vision': {
    title: `Vision & Mission | ${orgConfig.name}`,
    description: orgConfig.vision?.subtitle || orgConfig.tagline
  },
  '/council': {
    title: `Leadership Council | ${orgConfig.name}`,
    description: `Meet the leadership team guiding ${orgConfig.name}.`
  },
  '/associates': {
    title: `Associates | ${orgConfig.name}`,
    description: `Partner organizations and associates working with ${orgConfig.name}.`
  },
  '/timeline': {
    title: `Timeline | ${orgConfig.name}`,
    description: `Milestones and history of ${orgConfig.name}.`
  },
  '/contact': {
    title: `Contact | ${orgConfig.name}`,
    description: `Get in touch with ${orgConfig.name}.`
  },
  '/privacy': {
    title: `Privacy Policy | ${orgConfig.name}`,
    description: `Privacy notice and data rights information for ${orgConfig.name}.`
  },
  '/terms': {
    title: `Terms & Conditions | ${orgConfig.name}`,
    description: `Terms of use for ${orgConfig.name}.`
  }
};

/**
 * @param {string} attr
 * @param {string} key
 * @param {string} content
 */
function upsertMeta(attr, key, content) {
  let el = document.head.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

export default function SeoHead() {
  const { pathname } = useLocation();

  useEffect(() => {
    const meta = ROUTE_META[pathname] || {
      title: orgConfig.name,
      description: orgConfig.tagline
    };
    const baseUrl = String(orgConfig.websiteUrl || '').replace(/\/$/, '');
    const canonicalUrl = baseUrl ? `${baseUrl}${pathname}` : '';

    document.title = meta.title;
    upsertMeta('name', 'description', meta.description);
    upsertMeta('property', 'og:title', meta.title);
    upsertMeta('property', 'og:description', meta.description);
    if (canonicalUrl) {
      upsertMeta('property', 'og:url', canonicalUrl);
      let link = document.head.querySelector('link[rel="canonical"]');
      if (!link) {
        link = document.createElement('link');
        link.setAttribute('rel', 'canonical');
        document.head.appendChild(link);
      }
      link.setAttribute('href', canonicalUrl);
    }
    if (baseUrl && orgConfig.logoPath) {
      upsertMeta('property', 'og:image', `${baseUrl}${orgConfig.logoPath}`);
    }

    const ldId = 'org-jsonld';
    let script = /** @type {HTMLScriptElement | null} */ (document.getElementById(ldId));
    if (!script) {
      script = document.createElement('script');
      script.id = ldId;
      script.type = 'application/ld+json';
      document.head.appendChild(script);
    }
    script.textContent = JSON.stringify({
      '@context': 'https://schema.org',
      '@type': 'Organization',
      name: orgConfig.name,
      url: baseUrl || undefined,
      logo: baseUrl && orgConfig.logoPath ? `${baseUrl}${orgConfig.logoPath}` : undefined,
      potentialAction: {
        '@type': 'DonateAction',
        target: baseUrl ? `${baseUrl}/donate` : '/donate'
      }
    });
  }, [pathname]);

  return null;
}
