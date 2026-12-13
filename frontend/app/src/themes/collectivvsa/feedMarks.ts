// Where the ink of each post category's mark sits in its frame, so the marks line up in the feed.
import type { FeedMarkGeometry } from '../../components/feedMark';

export const FEED_MARKS: FeedMarkGeometry = {
  frame: 59,
  inkTop: {
    micHand: 0.087,
    bubble: 0.187,
    reply: 0.194,
    ballot: 0.124,
    chart: 0.159,
    pin: 0.033,
    tally: 0.127,
    flag: 0.011,
    thumbUp: 0.146,
    hand: 0.061,
  },
  inkBottom: {
    micHand: 0.905,
    bubble: 0.813,
    reply: 0.838,
    ballot: 0.874,
    chart: 0.874,
    pin: 0.966,
    flag: 0.952,
    tally: 0.91,
    thumbUp: 0.879,
    hand: 0.96,
  },
};
