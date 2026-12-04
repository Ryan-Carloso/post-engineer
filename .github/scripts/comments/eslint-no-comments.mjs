export const NO_COMMENTS_MESSAGE =
  'Source files carry no comments: name things so the code explains itself. `node .github/scripts/comments/check.mjs --fix` strips them.';

const noComments = {
  meta: { type: 'problem', schema: [], messages: { comment: NO_COMMENTS_MESSAGE } },
  create(context) {
    return {
      Program() {
        for (const comment of context.sourceCode.getAllComments()) {
          if (comment.type === 'Shebang') continue;
          context.report({ loc: comment.loc, messageId: 'comment' });
        }
      },
    };
  },
};

export const commentsPlugin = { rules: { 'no-comments': noComments } };

export const GENERATED_FILES = ['**/*.gen.*'];
