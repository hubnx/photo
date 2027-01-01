import { platformSizes, type PlatformId } from '@hubnx/web-parts/platform-sizes';

export const activeSizes = () => platformSizes.filter(size => !size.retired);
export const platformNames: Record<PlatformId, string> = {
  instagram: 'Instagram', facebook: 'Facebook', youtube: 'YouTube', x: 'X',
  linkedin: 'LinkedIn', tiktok: 'TikTok', pinterest: 'Pinterest',
};
