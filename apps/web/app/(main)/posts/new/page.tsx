import { PinterestBoardDialog } from '../../accounts/pinterest-board-dialog';
import { PostComposer } from './post-composer';

export default function NewPostPage() {
  return (
    <>
      <PostComposer />
      <PinterestBoardDialog />
    </>
  );
}
