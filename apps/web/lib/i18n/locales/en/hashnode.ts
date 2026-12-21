export const hashnodeStrings = {
  accounts: {
    hashnodeLabel: 'Hashnode',
    hashnodeDescription:
      'Publish blog posts with a cover image to your Hashnode publication using a Personal Access Token.',
    hashnodeConnectTitle: 'Connect Hashnode',
    hashnodeConnectHint:
      'Hashnode has no OAuth: create a Personal Access Token in Hashnode settings and choose the publication to publish to. Hashnode Pro is required on the publication; the API only lists Pro publications.',
    hashnodePublicationLabel: 'Publication ID or host',
    hashnodeTokenLabel: 'Personal Access Token',
    hashnodeConnect: 'Connect Hashnode',
    hashnodeSecurityHint:
      'The Personal Access Token works like a password for your Hashnode account. It is stored encrypted and never shown again — revoke it in Hashnode settings if it leaks.',
    hashnodeConnectError: 'Could not connect Hashnode. Check the Personal Access Token and the publication.',
    hashnodeLoadPublications: 'Find publications',
    hashnodePublicationsLabel: 'Publication',
    hashnodePublicationSelectPlaceholder: 'Choose a publication',
    hashnodeLoadingPublications: 'Finding publications...',
    hashnodeNoPublications:
      'No publication is available through the API. Hashnode only lists publications with an active Hashnode Pro plan: activate Pro on your publication and try again.',
    hashnodeMultiplePublications: 'You manage more than one publication. Choose which one to connect.',
    hashnodeUseManual: 'Enter publication ID or host instead',
    hashnodeUseList: 'Choose from my publications',
    hashnodeManualLabel: 'Publication ID or host',
    hashnodeErrorToken:
      'Hashnode rejected the Personal Access Token. Create a new token in Hashnode settings and try again.',
    hashnodeErrorPlan:
      'This publication needs an active Hashnode Pro plan to publish through the API. Activate Hashnode Pro on the publication and try again.',
    hashnodeErrorPermission:
      'This Hashnode account cannot publish in the selected publication. Choose a publication where you are the owner or have publishing permission.',
    hashnodeErrorNotFound: 'Hashnode could not find that publication. Check the publication ID or host and try again.',
    hashnodeErrorRateLimit: 'Hashnode rate-limited the request. Wait a moment and try again.',
    hashnodeErrorFailed: 'Could not reach Hashnode right now. Try again shortly.',
    hashnodePublicationRequired: 'Choose a Hashnode publication.',
    hashnodeProNotice: 'Hashnode Pro is required to publish through the API.',
  },
};
