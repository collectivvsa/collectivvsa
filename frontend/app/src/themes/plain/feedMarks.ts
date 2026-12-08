// The size and measured placement of the plain theme's category icons in the feed.
import type { FeedMarkGeometry } from '../../components/feedMark';

export const FEED_MARKS: FeedMarkGeometry = {
  frame: 40,
  inkTop: {
    bubble: 0.042,
    micHand: 0.042,
    ballot: 0.167,
    chart: 0.083,
    pin: 0.042,
    flag: 0.042,
    tally: 0.125,
    reply: 0.25,
    briefcase: 0.042,
    thumbUp: 0.042,
    hand: 0.042,
  },
  inkBottom: {
    bubble: 0.958,
    micHand: 0.958,
    ballot: 0.833,
    chart: 0.917,
    pin: 0.958,
    flag: 0.958,
    tally: 0.875,
    reply: 0.792,
    briefcase: 0.875,
    thumbUp: 0.958,
    hand: 0.958,
  },
};
