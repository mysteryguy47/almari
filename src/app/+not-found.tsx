import { router } from 'expo-router';

import { Button } from '@/components/Button';
import { EmptyState, Screen } from '@/components/Layout';

/** A link to a page Almari does not have (an old link, a typo): say so plainly and offer a way home. */
export default function NotFoundScreen() {
  return (
    <Screen title="Not found" testID="not-found">
      <EmptyState
        icon="Search"
        title="This page is not in the almari"
        line="The link may be old, or the item was moved."
        action={<Button label="Go to Home" onPress={() => router.replace('/')} testID="not-found-home" />}
      />
    </Screen>
  );
}
