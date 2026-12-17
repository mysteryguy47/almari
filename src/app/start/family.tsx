import { Redirect, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';

import { Nameplate } from '@/components/Bits';
import { Button } from '@/components/Button';
import { ChipChoice, TextField } from '@/components/Fields';
import { Card, goHome, goOn, Screen, Section } from '@/components/Layout';
import { T } from '@/components/Text';
import { familyNameSuggestions, MAX_FAMILIES_PER_PERSON } from '@/domain/family-rules';
import { checkFamilyName, LIMITS } from '@/domain/validation';
import { useApp } from '@/store/app-store';
import { useAccount, useCtx } from '@/store/hooks';
import { hasOwnFamily, nextRoute } from '@/sync/account';
import { createFamily } from '@/sync/actions';
import { loadSetupDraft, toast, useUi } from '@/store/ui-store';
import { space } from '@/theme/tokens';

/** First-run step 2: name the family. The name becomes the app's title for everyone in it. */
export default function NameFamily() {
  const params = useLocalSearchParams<{ again?: string }>();
  const again = params.again === '1';
  // The "About you" answers come in memory (never the page address). Starting another
  // family has none: the person is already in a family.
  const about = useUi((s) => (again ? undefined : s.setupAbout));
  const account = useAccount();
  const noAccount = useApp((s) => !!s.device.noAccount);
  const current = useCtx();
  // Another family, without an account: the name they already go by in this one.
  const fullName = about?.fullName || account?.name || (current && !current.family.isSample ? current.viewer.fullName : '') || '';
  const suggestions = familyNameSuggestions(fullName);
  const [name, setName] = useState(suggestions[0] ?? '');
  // The suggested name follows the answers (they can arrive a moment late, after a reload) until a name is typed or picked.
  const [named, setNamed] = useState(false);
  if (!named && name !== (suggestions[0] ?? '')) setName(suggestions[0] ?? '');
  const chooseName = (value: string) => {
    setNamed(true);
    setName(value);
  };
  const [tried, setTried] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The family is already made (Back, or the browser's back button): go on from where setup is,
  // never make a second one (re-test N6).
  useFocusEffect(
    useCallback(() => {
      if (!again && hasOwnFamily()) goOn(nextRoute());
    }, [again]),
  );
  // After a reload the answers come back from this tab's sealed session storage (re-test N18).
  // Only answers confirmed with "Continue": anything less goes back to step 1, filled in as it was.
  const [lookedBack, setLookedBack] = useState(false);
  useEffect(() => {
    if (again || about) return;
    let live = true;
    void loadSetupDraft().then((draft) => {
      if (!live) return;
      if (draft?.confirmed && draft.about.fullName.trim()) useUi.getState().setSetupAbout(draft.about);
      else setLookedBack(true);
    });
    return () => {
      live = false;
    };
  }, [again, about]);
  if (!account && !noAccount) return <Redirect href="/welcome" />;
  if (!again && !about) return lookedBack ? <Redirect href="/start/you" /> : <Screen title="Name your family" subtitle="Step 2 of 4" back={false} testID="start-family-wait">{null}</Screen>;

  const check = checkFamilyName(name);
  const create = async () => {
    setTried(true);
    if (check.level === 'error') return;
    setBusy(true);
    const result = await createFamily(name, {
      fullName,
      dob: about?.dob,
      gender: about?.gender,
      phone: about?.phone,
    });
    setBusy(false);
    if (!result.ok) return setError(result.error);
    if (!again) useUi.getState().setSetupAbout(undefined);
    if (again) {
      toast(`${name} is ready`, { tone: 'success' });
      goHome();
    } else {
      useApp.getState().setSetupStep('members');
      // Steps 1 and 2 leave the stack, so Back cannot reach them and make a second family (re-test N6).
      if (router.canDismiss()) router.dismissAll();
      router.replace('/start/members');
    }
  };

  return (
    <Screen
      title={again ? 'Start another family' : 'Name your family'}
      subtitle={again ? `You can be in up to ${MAX_FAMILIES_PER_PERSON} families` : 'Step 2 of 4'}
      back={again || !!about}
      footer={<Button label="Create family" onPress={create} loading={busy} testID="create-family" />}
      testID="start-family"
    >
      <View style={styles.preview}>
        <Nameplate name={name.trim() || 'Your family'} />
      </View>
      <T variant="body" color="ink2" style={styles.lead}>This name is the title of the app for everyone in the family.</T>
      {suggestions.length ? (
        <Section title="Suggestions">
          <ChipChoice options={suggestions.map((s) => ({ value: s, label: s }))} value={name} onChange={chooseName} testID="family-suggestion" />
        </Section>
      ) : null}
      <TextField label="Family name" value={name} onChangeText={chooseName} max={LIMITS.familyName} required check={check} showCheck={tried} testID="family-name" />
      {error ? <T variant="smallStrong" color="sindoor">{error}</T> : null}
      {!account ? (
        <Card style={styles.invite}>
          <T variant="bodyStrong">On this phone only</T>
          <T variant="small" color="ink2">
            Your papers stay on this phone, locked, and never reach our server. You can back them up to the cloud later from Settings.
          </T>
        </Card>
      ) : !again ? (
        <Card style={styles.invite}>
          <T variant="bodyStrong">Were you invited?</T>
          <T variant="small" color="ink2">
            Then you do not need a new family. Open the invite link they sent you, signed in as {account?.email}.
          </T>
        </Card>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  preview: { alignItems: 'center', marginVertical: space.lg },
  lead: { marginBottom: space.lg, textAlign: 'center' },
  invite: { gap: space.sm, marginTop: space.md },
});
