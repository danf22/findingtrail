/** Contact for trial requests, inlined at build time (`VITE_CONTACT_EMAIL`). Empty when not configured. */
declare const __CONTACT_EMAIL__: string;
export const CONTACT_EMAIL = typeof __CONTACT_EMAIL__ === 'string' ? __CONTACT_EMAIL__ : '';
/** Prefilled trial request email, or '' without an address. */
export const trialHref = (email = CONTACT_EMAIL) =>
  email
    ? `mailto:${email}?subject=${encodeURIComponent('FindingTrail trial request')}&body=${encodeURIComponent(
        'Hi, I explored the FindingTrail demo and would like a trial of the AI assistant.\n\nCompany:\nRole:\nScanners we use:\n',
      )}`
    : '';
/** Author's LinkedIn profile: where the public demo sends people who ask for a trial. */
export const LINKEDIN_URL = 'https://www.linkedin.com/in/daniel-morales-yusty/';
