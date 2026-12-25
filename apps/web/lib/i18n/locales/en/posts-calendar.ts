export const postsCalendarStrings = {
  posts: {
    subtitle: 'Calendar of the posts made on the web and by your agent through the MCP.',
    newPostAction: 'New post',
    subtitleLoadError: 'Calendar unavailable. Filters are disabled.',
    calendarPrevMonth: 'Previous month',
    calendarNextMonth: 'Next month',
    calendarToday: 'Today',
    calendarGoToToday: 'Go to today',
    calendarTruncated: 'This month has more posts than the {count} limit; some are not shown.',
    calendarDayHeading: 'Posts on {date}',
    calendarDayPanelClose: 'Close day posts',
    calendarDayPostCountOne: '1 post',
    calendarDayPostCountMany: '{count} posts',
    calendarDayNone: 'No posts on this day.',
    calendarDayNoneHint: 'No post on this day. Create one with the "New post" button.',
    calendarMonthEmptyTitle: 'No posts in {month}',
    calendarMonthEmptyHint: 'No post this month. Create one with the "New post" button.',
    calendarMonthHeading: 'Posts in {month}',
    filterMonthEmptyTitle: 'No posts match this filter in {month}',
    clearFilters: 'Clear filters',
    accountEmptyTitle: 'No posts yet',
    accountEmptyHint: 'Create the first one with the "New post" button.',
    filterEmptyHint: 'Change the network, account or status to see other posts.',
    groupPublished: 'Success',
    groupFailed: 'Failed',
    groupScheduled: 'Scheduled',
    calendarLegend: 'Calendar legend',
    cardFailedPermanent: 'This post failed.',
    cardScheduleAgain: 'Schedule again',
    retryButton: 'Try again',
    retryError: 'Could not retry this post. Please try again.',
    retryKeptHint: 'The media is kept for {days} days so you can try again.',
    retryMediaExpired: 'The media of this post expired. Schedule it again.',
    retryPartial: 'Some accounts did not publish.',
    editPost: 'Edit post',
    editUnsavedChanges: 'Unsaved changes',
    editFieldChanged: 'changed — not saved yet',
    editFixMarkedField: 'Fix the marked field to try again',
    editSaveError: 'Could not save. Try again.',
    editSavedSuccess: 'Edited successfully',
    editTitleRequired: 'The title is required and cannot be empty.',
    editDescriptionRequired: 'The description is required and cannot be empty.',
    editDescriptionPlaceholder: 'Write the description…',
    editFailedTitleEmpty: 'It failed because the title is empty — fix the marked field below.',
    editFailedDescriptionEmpty: 'It failed because the description is empty — fix the marked field below.',
    editFailedFirstCommentEmpty: 'It failed because the first comment is empty — fix the marked field below.',
    editTitleFailedCause: 'Title required — this is what made the post fail.',
    editDescriptionFailedCause: 'Description required — this is what made the post fail.',
    editFirstCommentFailedCause: 'First comment required — this is what made the post fail.',
    editFieldFailedCause: 'This field is what made the post fail — fix it below.',
    editFailedFieldMarked: 'The post failed on this field — fix the marked field below.',
    cardExpired: 'This post expired.',
    cardDetails: 'See details',
    failureUploadLimit:
      '{provider} did not publish because the account hit an upload or rate limit. This usually clears on its own.',
    failureUploadLimitDone:
      '{provider} did not publish because the account hit an upload or rate limit. This usually clears on its own. Automatic retries are finished; schedule the post again later.',
    failureRcQuota:
      '{provider} did not publish because the Hive account does not have enough RC mana right now. RC mana regenerates on its own, so this post will resume automatically; powering up HIVE is optional.',
    publishedLate:
      '{provider} published this video after the scheduled time. The original time had already passed, so it went out as soon as the upload succeeded.',
    failureContentRejected:
      '{provider} rejected this post. The content or the media needs a change before it can be published. Only you can fix it.',
    failureEndpointUnavailable:
      '{provider} did not publish because its API address is unavailable or refused publishing. Check the account instance URL or reconnect the account.',
    failureRejected: '{provider} did not publish. The exact reason was not recognized.',
    failureSuspended: 'The {provider} account is suspended. Publishing resumes when the suspension is lifted — reconnecting will not fix it.',
    failureScopes: 'The {provider} account needs more permissions. Reconnect and accept every permission requested.',
    failureSiteUrl:
      'The {provider} account has the wrong site URL or API path. Reconnect it with the correct Admin API URL.',
    failurePermissionDenied:
      '{provider} refused this post because the connected user does not have permission to publish or upload media. Check the account role and permissions on the provider, then retry the post.',
    failureProviderUnavailable:
      '{provider} could not be reached at the configured site URL or its API is blocked. Check the site URL and that the REST API is enabled and not blocked, then retry the post.',
    failureProviderUnavailableGeneric:
      '{provider} could not be reached. Check the account connection with the provider, then retry the post.',
    failurePlanRequired: 'The {provider} publication needs an active Hashnode Pro plan before it can publish. Activate Pro on the publication, then schedule the post again.',
    failurePublicationPermission: 'The {provider} account can view this publication but cannot publish in it. Ask the publication owner for publish access or connect a publication where you can publish.',
    failurePublicationNotFound: 'The {provider} publication could not be found. Reconnect the Hashnode account and choose an existing Pro publication.',
    failureRetriesExhausted: '{provider} did not publish after {attempts} attempts.',
    failureRetryAt: 'Automatic retry scheduled for {retryAt}. No action is needed; do not wait for it now.',
    failureUnknown: '{provider} did not publish. The exact reason could not be confirmed.',
    failureAccessLapsedRemoved:
      '{provider} did not publish this post because the access for this account ended. The scheduled item was removed from {provider}: restore access and schedule the post again.',
    failureAccessLapsedKept:
      '{provider} did not publish this post because the access for this account ended. The scheduled item could not be removed from {provider}: delete it there before scheduling it again.',
    cardOpenDetail: 'Open post: {title}',
    cardPersonaLabel: 'Persona',
    userNoticeEmail:
      '{provider} did not publish because the email on this account is not verified. This is a problem with your account. Only you can fix it: verify the email on {provider}.',
    userNoticeSiteUrl:
      '{provider} did not publish because its saved site URL or API path is wrong. This is a problem with your account. Only you can fix it: reconnect {provider} with the correct Admin API URL.',
    userNoticeReconnect:
      '{provider} did not publish because the account needs to be reconnected. This is a problem with your account. Only you can fix it: reconnect {provider}.',
    userNoticeUnknown:
      '{provider} may already have published this video, but the publish record was lost. Check {provider} before posting it again: this slot will not retry on its own.',
    loadErrorCalendar: 'Could not load the posts calendar.',
    loadErrorSupporting: 'Could not load the post details.',
    loadErrorAccounts: 'Could not load the account labels.',
    loadErrorRetry: 'Try again',
    loadingPosts: 'Loading posts…',
    firstCommentLabel: 'First comment',
    firstCommentHint:
      'Posted as a comment right after the post goes live on {networks}. Other networks ignore this field. Up to {max} characters.',
    firstCommentNone: 'No first comment',
    firstCommentRequired: 'The first comment is required on the selected networks and cannot be empty.',
    editFirstComment: 'Edit first comment',
    firstCommentSaveError: 'Could not save the first comment. Try again.',
    commentWarningFailed:
      '{provider} published the post, but the first comment did not go through. The post is still live.',
    commentWarningReconnect:
      '{provider} published the post, but the first comment needs a new permission. Reconnect the {provider} account and try again.',
    commentWarningUnsupportedChat:
      '{provider} published the post, but a bot cannot comment on a channel post, so the first comment was skipped. In groups it replies to the post.',
    commentWarningTooLong:
      '{provider} published the post, but the first comment is over the network character limit and was skipped.',
  },
} as const;
