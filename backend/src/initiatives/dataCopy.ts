// The wording keys for the Data tab. The server chooses which sentence applies to each viewer, and the
// app supplies the words in the viewer's own language.

export type CopyRef = string | { key: string; params: Record<string, string | number> };
export type Copy = CopyRef | CopyRef[];

// Where the wording depends on who is viewing, the choice is made here. For example, a member who is not
// one of the organizers is told that the organizers' room holds messages they cannot read, and how many.
export const invCopy = {
  agreements: {
    organizerDescription: 'data.inv.agreements.organizerDescription',
    othersTitle: 'data.inv.agreements.othersTitle',
    participantDescription: 'data.inv.agreements.participantDescription',
    participantEmptyNote: 'data.inv.agreements.participantEmptyNote',
    title: 'data.inv.agreements.title',
  },
  blocklist: {
    title: 'data.inv.blocklist.title',
    description: (isOrganizer: boolean): Copy => [
      'data.inv.blocklist.description.base',
      'data.inv.blocklist.description.message',
      ...(isOrganizer ? [] : ['data.inv.blocklist.description.organizerOnly']),
    ],
    countNote: (total: number): Copy => ({ key: 'data.inv.blocklist.countNote', params: { count: total } }),
  },
  bookmarks: {
    description: 'data.inv.bookmarks.description',
    title: 'data.inv.bookmarks.title',
    roomWithheldTitle: 'data.inv.bookmarks.roomWithheldTitle',
    verifiedWithheldTitle: 'data.inv.bookmarks.verifiedWithheldTitle',
    note: (total: number): Copy =>
      total === 0 ? 'data.inv.bookmarks.note.empty' : { key: 'data.inv.bookmarks.note.count', params: { count: total } },
  },
  commitments: {
    organizerDescription: 'data.inv.commitments.organizerDescription',
    participantDescription: 'data.inv.commitments.participantDescription',
    title: 'data.inv.commitments.title',
  },
  deletionMarkers: {
    description: 'data.inv.deletionMarkers.description',
    title: 'data.inv.deletionMarkers.title',
    note: (total: number, shown: number, isOrganizer: boolean): Copy =>
      isOrganizer && total > shown
        ? { key: 'data.inv.deletionMarkers.note.truncated', params: { total, shown } }
        : { key: 'data.inv.deletionMarkers.note.count', params: { count: total } },
  },
  keyReissue: {
    description: 'data.inv.keyReissue.description',
    title: 'data.inv.keyReissue.title',
  },
  handoverOffer: {
    description: 'data.inv.handoverOffer.description',
    title: 'data.inv.handoverOffer.title',
  },
  groupKey: {
    description: 'data.inv.groupKey.description',
    title: 'data.inv.groupKey.title',
  },
  roomKey: {
    description: 'data.inv.roomKey.description',
    title: 'data.inv.roomKey.title',
  },
  verifiedKey: {
    description: 'data.inv.verifiedKey.description',
    title: 'data.inv.verifiedKey.title',
  },
  teamKey: {
    description: 'data.inv.teamKey.description',
    title: 'data.inv.teamKey.title',
  },
  orgReturn: {
    description: 'data.inv.orgReturn.description',
    title: 'data.inv.orgReturn.title',
  },
  deviceStorage: {
    description: 'data.inv.deviceStorage.description',
    note: 'data.inv.deviceStorage.note',
    title: 'data.inv.deviceStorage.title',
  },
  documents: {
    verifiedWithheldTitle: 'data.inv.documents.verifiedWithheldTitle',
    sealedTitle: 'data.inv.documents.sealedTitle',
    othersSuggestionsTitle: 'data.inv.documents.othersSuggestionsTitle',
    title: 'data.inv.documents.title',
    description: (isOrganizer: boolean): Copy => [
      'data.inv.documents.description.base',
      isOrganizer ? 'data.inv.documents.description.organizerHalf' : 'data.inv.documents.description.memberHalf',
    ],
    note: (total: number, isOrganizer: boolean): Copy =>
      total === 0
        ? isOrganizer ? 'data.inv.documents.note.emptyOrganizer' : 'data.inv.documents.note.emptyMember'
        : { key: 'data.inv.documents.note.count', params: { count: total } },
    suggestionTitle: (isOrganizer: boolean, suggesterUsername: string | null): Copy =>
      !isOrganizer
        ? 'data.inv.documents.suggestionTitle.yours'
        : suggesterUsername === null
          ? 'data.inv.documents.suggestionTitle.fromUnnamed'
          : { key: 'data.inv.documents.suggestionTitle.fromMember', params: { username: suggesterUsername } },
  },
  ephemeral: {
    description: 'data.inv.ephemeral.description',
    note: 'data.inv.ephemeral.note',
    title: 'data.inv.ephemeral.title',
  },
  files: {
    title: 'data.inv.files.title',
    description: (hasMore: boolean): Copy =>
      hasMore ? ['data.inv.files.description.base', 'data.inv.files.description.loadOlder'] : 'data.inv.files.description.base',
    countNote: (total: number): Copy => ({ key: 'data.inv.files.countNote', params: { count: total } }),
  },
  initiative: {
    description: 'data.inv.initiative.description',
    title: 'data.inv.initiative.title',
  },
  legal: {
    description: 'data.inv.legal.description',
    note: 'data.inv.legal.note',
    title: 'data.inv.legal.title',
  },
  logs: {
    description: 'data.inv.logs.description',
    note: 'data.inv.logs.note',
    title: 'data.inv.logs.title',
  },
  participants: {
    anotherWithheldTitle: 'data.inv.participants.anotherWithheldTitle',
    participantDescription: 'data.inv.participants.participantDescription',
    title: 'data.inv.participants.title',
    recordTitle: (isOrganizer: boolean, username: string | null, handle: string): Copy =>
      isOrganizer
        ? 'data.inv.participants.recordTitle.you'
        : username === null
          ? { key: 'data.inv.participants.recordTitle.noName', params: { handle } }
          : { key: 'data.inv.participants.recordTitle.named', params: { username } },
    selfTitle: (username: string | null): Copy =>
      username === null
        ? 'data.inv.participants.selfTitle.noName'
        : { key: 'data.inv.participants.selfTitle.named', params: { username } },
    organizerWithheldTitle: (name: string | null): Copy =>
      name === null
        ? 'data.inv.participants.organizerWithheldTitle.noName'
        : { key: 'data.inv.participants.organizerWithheldTitle.named', params: { name } },
    earlierOrganizerAccount: {
      yours: 'data.inv.participants.earlierOrganizerAccount.yours',
      withheld: 'data.inv.participants.earlierOrganizerAccount.withheld',
    },
    memberWithheldTitle: (username: string, isOrganizer: boolean | undefined, isCoOrganizer: boolean): Copy =>
      isOrganizer
        ? { key: 'data.inv.participants.memberWithheldTitle.organizer', params: { username } }
        : isCoOrganizer
          ? { key: 'data.inv.participants.memberWithheldTitle.coOrganizer', params: { username } }
          : { key: 'data.inv.participants.memberWithheldTitle.member', params: { username } },
    organizerDescription: (hasMore: boolean): Copy =>
      hasMore
        ? ['data.inv.participants.organizerDescription.base', 'data.inv.participants.organizerDescription.loadOlder']
        : 'data.inv.participants.organizerDescription.base',
    countNote: (total: number): Copy => ({ key: 'data.inv.participants.countNote', params: { count: total } }),
    othersNote: (others: number, hasMore: boolean): Copy =>
      others === 0
        ? 'data.inv.participants.othersNote.empty'
        : [
            { key: 'data.inv.participants.othersNote.count', params: { count: others } },
            hasMore
              ? 'data.inv.participants.othersNote.loadMore'
              : 'data.inv.participants.othersNote.allShown',
          ],
  },
  photos: {
    title: 'data.inv.photos.title',
    description: (hasMore: boolean): Copy =>
      hasMore ? ['data.inv.photos.description.base', 'data.inv.photos.description.loadOlder'] : 'data.inv.photos.description.base',
    countNote: (total: number): Copy => ({ key: 'data.inv.photos.countNote', params: { count: total } }),
  },
  platformTotals: {
    description: 'data.inv.platformTotals.description',
    note: 'data.inv.platformTotals.note',
    title: 'data.inv.platformTotals.title',
  },
  pollVotes: {
    organizerEmptyNote: 'data.inv.pollVotes.organizerEmptyNote',
    othersTitle: 'data.inv.pollVotes.othersTitle',
    participantDescription: 'data.inv.pollVotes.participantDescription',
    participantEmptyNote: 'data.inv.pollVotes.participantEmptyNote',
    title: 'data.inv.pollVotes.title',
    unnamedPoll: 'data.inv.pollVotes.unnamedPoll',
    withheldPoll: 'data.inv.pollVotes.withheldPoll',
    organizerDescription: (hasMore: boolean): Copy =>
      hasMore
        ? ['data.inv.pollVotes.organizerDescription.base', 'data.inv.pollVotes.organizerDescription.loadOlder']
        : 'data.inv.pollVotes.organizerDescription.base',
  },
  posts: {
    title: 'data.inv.posts.title',
    description: (hasMore: boolean): Copy =>
      hasMore ? ['data.inv.posts.description.base', 'data.inv.posts.description.loadOlder'] : 'data.inv.posts.description.base',
    countNote: (total: number): Copy => ({ key: 'data.inv.posts.countNote', params: { count: total } }),
    withheldTitle: (when: string): Copy => ({ key: 'data.inv.posts.withheldTitle', params: { when } }),
  },
  titles: {
    message: (who: string, kind: string, when: string): Copy => ({ key: 'data.inv.titles.message', params: { who, kind, when } }),
    who: {
      you: 'data.inv.titles.who.you',
      organizer: 'data.inv.titles.who.organizer',
      collectivvsaTeam: 'data.inv.titles.who.collectivvsaTeam',
      professionalOrganizer: 'data.inv.titles.who.professionalOrganizer',
    },
    kind: {
      message: 'data.inv.titles.kind.message',
      poll: 'data.inv.titles.kind.poll',
      announcement: 'data.inv.titles.kind.announcement',
      automaticAnnouncement: 'data.inv.titles.kind.automaticAnnouncement',
      strikeAnnouncement: 'data.inv.titles.kind.strikeAnnouncement',
      meetingAnnouncement: 'data.inv.titles.kind.meetingAnnouncement',
      structureTestRecord: 'data.inv.titles.kind.structureTestRecord',
      meetingInvitation: 'data.inv.titles.kind.meetingInvitation',
      reply: 'data.inv.titles.kind.reply',
    },
  },
  room: {
    title: 'data.inv.room.title',
    description: (hasMore: boolean): Copy =>
      hasMore ? ['data.inv.room.description.base', 'data.inv.room.description.loadOlder'] : 'data.inv.room.description.base',
    descriptionWithheld: 'data.inv.room.descriptionWithheld',
    withheldTitle: 'data.inv.room.withheldTitle',
    countNote: (total: number): Copy => ({ key: 'data.inv.room.countNote', params: { count: total } }),
  },
  verified: {
    title: 'data.inv.verified.title',
    description: (hasMore: boolean): Copy =>
      hasMore ? ['data.inv.verified.description.base', 'data.inv.room.description.loadOlder'] : 'data.inv.verified.description.base',
    descriptionWithheld: 'data.inv.verified.descriptionWithheld',
    withheldTitle: 'data.inv.verified.withheldTitle',
    meetingTitle: 'data.inv.verified.meetingTitle',
    strikeTitle: 'data.inv.verified.strikeTitle',
    testTitle: 'data.inv.verified.testTitle',
    countNote: (total: number): Copy => ({ key: 'data.inv.verified.countNote', params: { count: total } }),
  },
  push: {
    description: 'data.inv.push.description',
    emptyNote: 'data.inv.push.emptyNote',
    title: 'data.inv.push.title',
  },
  reports: {
    othersTitle: 'data.inv.reports.othersTitle',
    title: 'data.inv.reports.title',
    description: (isParticipant: boolean): Copy =>
      isParticipant
        ? ['data.inv.reports.description.base', 'data.inv.reports.description.leaveNote', 'data.inv.reports.description.tail']
        : ['data.inv.reports.description.base', 'data.inv.reports.description.tail'],
    note: (total: number): Copy =>
      total === 0 ? 'data.inv.reports.note.empty' : { key: 'data.inv.reports.note.count', params: { count: total } },
  },
  sessions: {
    description: 'data.inv.sessions.description',
    title: 'data.inv.sessions.title',
  },
  support: {
    emptyNote: 'data.inv.support.emptyNote',
    othersTitle: 'data.inv.support.othersTitle',
    ownTitle: 'data.inv.support.ownTitle',
    teamNoteTitle: 'data.inv.support.teamNoteTitle',
    title: 'data.inv.support.title',
    professionalTitle: 'data.inv.support.professionalTitle',
    othersProfessionalTitle: 'data.inv.support.othersProfessionalTitle',
    description: (isParticipant: boolean, professionalOrganizers: boolean): Copy => [
      'data.inv.support.description.base',
      ...(isParticipant ? ['data.inv.support.description.leaveNote'] : []),
      'data.inv.support.description.tail',
      ...(professionalOrganizers ? ['data.inv.support.description.professional'] : []),
    ],
  },
  teamThread: {
    title: 'data.inv.teamThread.title',
    memberDescription: 'data.inv.teamThread.memberDescription',
    leadDescription: 'data.inv.teamThread.leadDescription',
    emptyNote: 'data.inv.teamThread.emptyNote',
  },
  trust: {
    title: 'data.inv.trust.title',
    description: 'data.inv.trust.description',
  },
} as const;
