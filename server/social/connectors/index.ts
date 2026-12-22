import type { PlatformId } from '../../../src/social/rules';
import type { ConnectorFactory } from '../connector';
import { facebookConnector } from './facebook';
import { instagramConnector } from './instagram';
import { linkedinConnector } from './linkedin';
import { tiktokConnector } from './tiktok';
import { xConnector } from './x';
import { youtubeConnector } from './youtube';

/** Each platform's connector (D-226). None has yet been tried against the live API. */
export const CONNECTORS: Readonly<Record<PlatformId, ConnectorFactory>> = {
  facebook: facebookConnector,
  instagram: instagramConnector,
  linkedin: linkedinConnector,
  youtube: youtubeConnector,
  tiktok: tiktokConnector,
  x: xConnector,
};
