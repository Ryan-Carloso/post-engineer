'use client';
import { registerBones } from 'boneyard-js';
import { configureBoneyard } from 'boneyard-js/react';

import _account from './account.bones.json';
import _accounts from './accounts.bones.json';
import _new_post from './new-post.bones.json';
import _personas from './personas.bones.json';
import _post_detail from './post-detail.bones.json';
import _posts_calendar from './posts-calendar.bones.json';
import _posts_review from './posts-review.bones.json';
import _posts_scripts from './posts-scripts.bones.json';
import _recipes from './recipes.bones.json';

export const BONE_NAMES = ['account', 'accounts', 'new-post', 'personas', 'post-detail', 'posts-calendar', 'posts-review', 'posts-scripts', 'recipes'] as const;

configureBoneyard({"color":"#e4edf3","darkColor":"#1b2840","animate":"shimmer","shimmerColor":"#f7fafc","darkShimmerColor":"#25344f","speed":"1.8s","select":"viewport"});

registerBones({
  "account": _account,
  "accounts": _accounts,
  "new-post": _new_post,
  "personas": _personas,
  "post-detail": _post_detail,
  "posts-calendar": _posts_calendar,
  "posts-review": _posts_review,
  "posts-scripts": _posts_scripts,
  "recipes": _recipes,
});
