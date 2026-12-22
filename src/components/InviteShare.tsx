/** Sending an invite link, or a reminder: WhatsApp first (that is how families talk), then the share sheet or a copy. */
import * as Linking from 'expo-linking';
import { Platform, Share, StyleSheet, View } from 'react-native';

import { copyText } from '@/lib/device';
import { toast } from '@/store/ui-store';
import { space } from '@/theme/tokens';

import { Button } from './Button';
import { Qr } from './Qr';
import { Sheet } from './Sheet';
import { T } from './Text';

export function inviteMessage(name: string, familyName: string, link: string): string {
  return `${name}, join ${familyName} on Almari, our family's locked almari for papers. Open this link and sign in with this email: ${link}`;
}

/**
 * Straight into WhatsApp, never through a web address: the link in the message carries the key
 * to the family, and wa.me would get the whole message in its query string (re-test N32). On a
 * phone, the WhatsApp app takes it directly (whatsapp://), or the share sheet without WhatsApp.
 * On the web, the browser's share sheet; where there is none, the message is copied to paste.
 */
export async function sendOnWhatsApp(message: string) {
  if (Platform.OS !== 'web') {
    try {
      await Linking.openURL(`whatsapp://send?text=${encodeURIComponent(message)}`);
    } catch {
      await Share.share({ message }).catch(() => undefined);
    }
    return;
  }
  if (typeof navigator !== 'undefined' && navigator.share) {
    await navigator.share({ text: message }).catch(() => undefined);
    return;
  }
  await copyText(message, { sensitive: true });
  toast('Message copied. Paste it into a WhatsApp chat.', { tone: 'success' });
}

export function InviteActions({ link, message }: { link: string; message: string }) {
  const webShare = Platform.OS === 'web' && typeof navigator !== 'undefined' && !!navigator.share;
  const canShare = Platform.OS !== 'web' || webShare;
  const share = () =>
    webShare ? navigator.share({ text: message }).catch(() => undefined) : Share.share({ message }).catch(() => undefined);
  return (
    <View style={styles.actions}>
      <Button label="Send on WhatsApp" icon="MessageCircle" onPress={() => void sendOnWhatsApp(message)} testID="invite-whatsapp" />
      {canShare ? (
        <Button
          label="Share another way"
          variant="secondary"
          icon="Share2"
          onPress={share}
          testID="invite-share"
        />
      ) : null}
      <Button
        label="Copy the link"
        variant="secondary"
        icon="Copy"
        testID="invite-copy"
        onPress={async () => {
          await copyText(link, { sensitive: true });
          toast('Link copied', { tone: 'success' });
        }}
      />
    </View>
  );
}

export function InviteSheet({ visible, onClose, name, email, familyName, link }: { visible: boolean; onClose: () => void; name: string; email: string; familyName: string; link: string }) {
  return (
    <Sheet visible={visible} onClose={onClose} title={`Invite ${name}`} subtitle={`They join when they open this link signed in as ${email}.`} testID="invite-sheet">
      <View style={styles.body}>
        <InviteActions link={link} message={inviteMessage(name, familyName, link)} />
        <View style={styles.qr}>
          <Qr text={link} label={`Invite link for ${name}, as a QR code`} size={168} testID="invite-qr" />
          <T variant="small" color="ink2" align="center">Setting up a phone in person? They can scan this.</T>
        </View>
        <T variant="small" color="ink3" testID="invite-link" selectable numberOfLines={2}>{link}</T>
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: space.lg },
  actions: { gap: space.md },
  qr: { alignItems: 'center', gap: space.sm },
});
