import type { PollTallyEntry, Post } from '../../api/types';

export function tallyAt(tally: readonly PollTallyEntry[], index: number, option: string): PollTallyEntry | undefined {
  return tally.find((entry) => (entry.optionIndex !== undefined ? entry.optionIndex === index : entry.optionValue === option));
}

export function myAnswerIndex(post: Post): number {
  if (post.myResponseIndex !== undefined && post.myResponseIndex !== null) return post.myResponseIndex;
  return post.myResponse != null ? (post.options ?? []).indexOf(post.myResponse) : -1;
}

export function myChoiceIndexes(post: Post): Set<number> {
  if (post.myChoiceIndexes) return new Set(post.myChoiceIndexes);
  const options = post.options ?? [];
  return new Set((post.myChoices ?? []).map((choice) => options.indexOf(choice)).filter((i) => i >= 0));
}
