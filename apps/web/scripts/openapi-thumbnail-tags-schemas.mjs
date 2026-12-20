import {
  THUMBNAIL_BACKGROUNDS,
  THUMBNAIL_EXPRESSIONS,
  THUMBNAIL_FACES,
  THUMBNAIL_TAG_FLAGS,
  THUMBNAIL_TAG_KEYS,
  THUMBNAIL_TAG_SOURCES,
  THUMBNAIL_TAGS_RULE,
  THUMBNAIL_TAGS_YOUTUBE_ONLY,
  THUMBNAIL_TEXT_LENGTHS,
} from '../../../shared/contracts/thumbnail-tags-vocabulary.ts';

export function thumbnailTagsSchema(object) {
  const flags = Object.fromEntries(THUMBNAIL_TAG_FLAGS.map((flag) => [flag, { type: 'boolean' }]));
  return {
    ...object(
      {
        face: { type: 'string', enum: [...THUMBNAIL_FACES] },
        expression: { type: 'string', enum: [...THUMBNAIL_EXPRESSIONS] },
        text: { type: 'string', enum: [...THUMBNAIL_TEXT_LENGTHS], description: 'short is 1 to 3 words, long 4 or more.' },
        ...flags,
        background: { type: 'string', enum: [...THUMBNAIL_BACKGROUNDS] },
      },
      [...THUMBNAIL_TAG_KEYS],
    ),
    additionalProperties: false,
    description: `What the thumbnail shows, from fixed lists; ${THUMBNAIL_TAGS_RULE}.`,
  };
}

export function thumbnailTagsOperationSchemas({ success, object, str }) {
  const tags = thumbnailTagsSchema(object);
  return {
    'PUT /api/posts/[id]/thumbnail-tags': {
      description:
        'Sets the thumbnail tags of one post whose schedule targets YouTube or that has a YouTube publish result. An API key or OAuth caller writes as the agent and a browser session as the owner; the owner always overwrites, an agent never replaces owner tags.',
      request: { ...object({ tags }, ['tags']), additionalProperties: false },
      response: success({
        thumbnailTags: object(
          { tags, source: { type: 'string', enum: [...THUMBNAIL_TAG_SOURCES] }, updatedAt: str },
          ['tags', 'source', 'updatedAt'],
        ),
      }),
      extraResponses: {
        400: `Invalid input, or ${THUMBNAIL_TAGS_YOUTUBE_ONLY}.`,
        404: 'No such post, or a persona-scoped API key whose scope does not hold the post persona.',
        409: 'An agent wrote over tags the owner set.',
      },
    },
  };
}
