import { PREFECTURES, type Prefecture } from '../lib/prefectures.ts';
import { PREFECTURE_CENTERS } from './geo.ts';

// One pin per prefecture with campaigns; a chosen prefecture hides the rest. A box with no prefecture gets no pin.
export const campaignPins = <C extends { prefecture: Prefecture | null }>(
  campaigns: ReadonlyArray<C>,
  pref: Prefecture | '',
) =>
  PREFECTURES.flatMap((name) => {
    const here = campaigns.filter(
      (campaign) => campaign.prefecture === name && (!pref || pref === name),
    );

    return here.length > 0 ? [{ ...PREFECTURE_CENTERS[name], campaigns: here }] : [];
  });
