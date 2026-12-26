// Every message the server writes for members: emails, push notifications, notification lines and the
// copyright notice. The notifications name no group, workplace or person.

// Emails. The sign-in code's email names no product, since it goes to a work address. The reset and rejoin
// links name it in their subject, so a real one can be told from a fake.
export const email = {
  verificationCode: {
    subject: 'Your sign-in code',
    text: (code: string) =>
      `Your one-time code is ${code}. It expires in about 10 minutes. If you didn't request it, you can ignore this email.`,
  },
  notificationDigest: {
    subject: 'An update from your CollectivvsA group',
  },
  recoveryLink: {
    subject: 'Your CollectivvsA reset link',
    text: (url: string) =>
      `Someone asked to reset the password for your CollectivvsA account. Open this link within the hour to choose a new one: ${url}

If that was not you, ignore this email. Nothing changes until the link is used, and it works only once.`,
  },
  returnLink: {
    subject: 'Your CollectivvsA rejoin link',
    text: (url: string, waitDays: number) =>
      `Someone used your old organizer key to ask to rejoin your CollectivvsA group as a member, and chose this address to prove it is you. Open this link within the hour to confirm: ${url}

After you confirm, the co-organizers have ${waitDays} days to stop the request before you can sign in. If this was not you, ignore this email and tell a co-organizer.`,
  },
  returnNotice: {
    subject: 'Someone asked to sign in to your account',
    text: () =>
      `Someone used your old CollectivvsA organizer key to ask to rejoin your group as a member. If that was you, there is nothing to do: you can sign in once the waiting period is over.

If it was not you, tell a co-organizer now. Any of them can stop the request before it takes effect.`,
  },
  seatRequested: {
    subject: 'Someone asked to take over your role',
    text: (windowDays: number) =>
      `A co-organizer has asked to take over as organizer of your initiative on CollectivvsA. Nothing changes unless a second co-organizer agrees, and even then you have ${windowDays} days to stop it.

Open the app to see who asked. If you did not expect this, sign in with your organizer key: the request is at the top of your dashboard, with a button to stop it. If you have lost your key and want a co-organizer to take over, there is nothing you need to do.`,
  },
  seatApproved: {
    subject: 'A request to take over your role was approved',
    text: (when: string | null) =>
      `A second co-organizer has agreed to the request to take over as organizer of your initiative on CollectivvsA. ${
        when === null
          ? 'Its waiting period is paused for now, so it cannot take effect yet. The app shows the details.'
          : `If nobody stops it, the co-organizer who asked becomes the organizer on ${when}. The app shows the exact time.`
      }

To stop it, open the app and sign in with your organizer key. The request is at the top of your dashboard, with a button to stop it. If you have lost your key and want this to happen, there is nothing you need to do.`,
  },
  operatorNotice: {
    contactUsSubject: 'CollectivvsA: a Contact conversation is waiting',
    contactUsText: 'A member wrote in Contact, and the conversation is waiting for a reply.',
    professionalSubject: 'CollectivvsA: a member is waiting for your reply',
    professionalText: 'A member wrote to the labor organizers, and the conversation is waiting for a reply.',
    professionalSummaryText: (waiting: number, begun: number) =>
      `Conversations with members: ${waiting} waiting for a reply, ${begun} new in the last 24 hours.`,
    professionalOpen: 'Open the console to see it.',
    professionalOpenAt: (url: string) => `Open the console to see it: ${url}`,
    reportSubject: 'CollectivvsA: a post was reported',
    reportText: 'A post was reported and is waiting in the reports queue.',
    summarySubject: 'CollectivvsA: your daily summary',
    summaryText: (contactWaiting: number, contactNew: number, reportsOpen: number, reportsNew: number) =>
      `Contact: ${contactWaiting} waiting for a reply, ${contactNew} new in the last 24 hours.
Reported posts: ${reportsOpen} open, ${reportsNew} new in the last 24 hours.`,
    open: 'Open the operator console to see it.',
    openAt: (url: string) => `Open the operator console to see it: ${url}`,
    footer: 'You chose these emails in the console settings, where you can change or turn them off.',
  },
} as const;

// Push notification text, saying only what kind of thing happened. The test one goes only to the device
// that asked.
export const push = {
  title: 'CollectivvsA',
  testTitle: 'Notifications are working',
  testBody: 'This is the test you asked for. Real notifications say only what kind of thing happened, never the details.',
  seatRequestedBody:
    'A co-organizer has asked to take over as organizer. Open the app to see the request, and stop it if you did not expect it.',
  seatApprovedBody: (when: string | null) =>
    when === null
      ? 'A request to take over as organizer was approved. Open the app to see it, and stop it if you did not expect it.'
      : `A request to take over as organizer was approved and can take effect on ${when}. Open the app to stop it if you did not expect it.`,
} as const;

// One line per kind of notification, each saying only what kind of thing happened and to open the app.
export const digest = {
  update: 'A new update was posted in your organizing initiative. Open the app to see it.',
  poll: 'A new poll was posted in your organizing initiative. Open the app to respond.',
  strikeScheduled: 'A strike has been scheduled in your organizing initiative. Open the app for the date and to commit.',
  strikeCancelled: 'A scheduled strike was cancelled in your organizing initiative. Open the app for details.',
  strikeCompleted: 'A strike in your organizing initiative was marked completed. Open the app for the recap.',
  meetingScheduled:
    'An in-person meeting has been scheduled in your organizing initiative. Open the app for the details.',
  meetingCancelled: 'A scheduled in-person meeting was cancelled in your organizing initiative. Open the app for details.',
  meetingCompleted: 'An in-person meeting in your organizing initiative was marked completed. Open the app for the recap.',
  unionDriveStarted:
    'Pledges for a union are open in your organizing initiative. Open the app to learn more and pledge your support.',
  documentCreated:
    'A new shared document is available in your organizing initiative. Open the app to read it and suggest edits.',
  closure: 'Your organizing initiative is being closed; its content and contacts will be erased. Thanks for taking part.',
  closureInactivity:
    'Your organizing initiative is being closed automatically because it has been inactive for a while. Its content and contacts will be erased. Thanks for taking part.',
  strikeReminder: 'Reminder: a strike in your organizing initiative starts in about 24 hours. Open the app for the details.',
  meetingReminder: 'Reminder: a meeting in your organizing initiative is in about 24 hours. Open the app for the details.',
  checkinReminder: 'Your strike is underway. Open the app to start day-of check-in if you want to track turnout.',
  inactivityWarning:
    'Your organizing initiative will be auto-deleted soon due to inactivity. Open the app and post an update to keep it active.',
  codeJoinBurst: 'An unusual number of people joined your organizing initiative in the last hour. Open the app if you did not expect it.',
  keyWaiting: 'Someone new in your organizing initiative is waiting to read its messages. Open the app to pass them the key.',
  memberNoticeTeam: 'There is something new for you in your organizing initiative. Open the app to see it.',
  memberNoticeKeyArrived: `You can now read your organizing initiative's messages. Open the app to see them.`,
  emailFooter: 'You chose to get these. You can turn them off in the app at any time.',
} as const;

// The notice sent to a post's author when access to it is disabled over a copyright claim, with what
// filing a counter-notification would disclose.
export const support = {
  postWithheld: (reference: string, retentionDays: number, complainantNotice?: string) =>
    [
      'Access to one of your posts has been disabled while a copyright claim about it is reviewed. '
        + 'Nobody can read it, including you. It is not deleted.',
      `Reference: ${reference}`,
      'If you believe this happened by mistake or because the wrong material was identified, you can '
        + 'send a counter-notification to our Copyright Agent. Their address is in section 14 of the '
        + 'Terms of Service. Quote the reference above so they can match it to the right post.',
      'Please read that section before you decide. A counter-notification is a sworn legal document '
        + 'and it is not anonymous: it has to carry your name, your address and your telephone number, '
        + 'and the law requires us to send a copy of it to the person who complained. This app is '
        + 'built so that we never hold any of those details, and filing would disclose all of them.',
      `You do not have to file one. If you do nothing, the post stays disabled and is deleted after `
        + `${retentionDays} days.`,
      'You can reply here if you have questions.',
      ...(complainantNotice
        ? ['This is the notice we received, in full:', complainantNotice]
        : []),
    ].join('\n\n'),
} as const;
