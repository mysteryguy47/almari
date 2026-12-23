import { Image } from 'expo-image';
import { Redirect, router, useLocalSearchParams, useNavigation } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import Animated, { FadeIn, LinearTransition } from 'react-native-reanimated';

import { useSaveAnyway } from '@/components/SaveAnyway';
import { Chip } from '@/components/Bits';
import { Button, ButtonRow } from '@/components/Button';
import { Cropper } from '@/components/Cropper';
import { DocThumb, useFileUrl } from '@/components/DocThumb';
import { DateField, TextField, ToggleRow, type HalfDate } from '@/components/Fields';
import { Icon } from '@/components/Icon';
import { HandOverNote, leaveHandedOver } from '@/components/ItemBits';
import { Card, Screen, Section } from '@/components/Layout';
import { useLeaveGuard } from '@/components/LeaveGuard';
import { BankMark, DocMark, NumberPlate } from '@/components/Marks';
import { countFilled, More, MoreGroup } from '@/components/More';
import { FAMILY, MemberPicker } from '@/components/MemberPicker';
import { useLockInFront } from '@/components/Security';
import { TemplatePicker } from '@/components/TemplatePicker';
import { T } from '@/components/Text';
import { VehicleSheet } from '@/components/VehicleSheet';
import { displayName, findMember, keepsToThemselves, seenByWholeFamily, visibleTo } from '@/domain/access';
import { bankShortName } from '@/domain/banks';
import { formatDate } from '@/domain/dates';
import { extractFromText, suggestFor, type Suggestion } from '@/domain/extract';
import { knownNumber, refill, sameWords, type NumberSource } from '@/domain/filled-in';
import { maskTail } from '@/domain/money';
import {
  getCategory, getTemplate, nameInSentence, scopeOfTemplate, versionLabelsFor, type CategoryId, type Template,
} from '@/domain/templates';
import { MAIN_VERSION, type FileRef } from '@/domain/types';
import {
  checkAadhaar, checkDocDescription, checkDocTitle, checkDrivingLicence, checkFile, checkIfsc, checkPan, checkPassport,
  checkVoterId, fileKindOf, formatBytes, LIMITS, OK, type Check,
} from '@/domain/validation';
import { docVersions, existingUnique, MAX_PAGES, MAX_VERSIONS, versionFiles } from '@/domain/versions';
import { findVehicle, vehicleDocTitle, vehiclesOf } from '@/domain/vehicles';
import { initCrypto, randomKey, toB64 } from '@/lib/crypto';
import { haptic } from '@/lib/device';
import { askOnceForReminders } from '@/lib/notify';
import { OCR_AVAILABLE, OCR_UNAVAILABLE_REASON, recognize } from '@/lib/ocr';
import { ORIGINAL_PLACES } from '@/lib/options';
import { usePagesComing } from '@/lib/pages-coming';
import { claimDraft, draftFor, dropDraft, photoTaken, stillThere, takeLate, withDraft, type PaperDraft } from '@/lib/paper-draft';
import { pickFromCamera, pickFromFiles, pickFromPhotos, type PickResult } from '@/lib/pick';
import { prepareFile } from '@/lib/prepare-file';
import { useApp } from '@/store/app-store';
import { fileUrl, saveFile, type PickedFile } from '@/store/files';
import { useCtx } from '@/store/hooks';
import { newId } from '@/store/secrets';
import { toast } from '@/store/ui-store';
import { useTheme, useLargeTap } from '@/theme/ThemeProvider';
import { radius, space } from '@/theme/tokens';
import { useFades } from '@/lib/motion';
import { forgetCopies, PAPER_IMAGE_CACHE } from '@/lib/paper-cache';

type Slot = { kind: 'saved'; ref: FileRef } | { kind: 'new'; id: string; picked: PickedFile };

/** What the form holds: written down while Android's camera or a picker is in front (lib/paper-draft). */
interface Held {
  template: string;
  ownerId: string;
  slots: Slot[];
  vehicleId?: string;
  accountId?: string;
  title: string;
  titleEdited: boolean;
  number: string;
  issueDate?: string;
  expiryDate?: string;
  halfDates: { issue?: HalfDate; expiry?: HalfDate };
  original: string;
  nominee: string;
  description: string;
  onlyMe: boolean;
  versionLabel: string;
  moreOpen: boolean;
}

function numberCheck(template: Template, value: string): Check {
  switch (template.number?.kind) {
    case 'aadhaar': return checkAadhaar(value);
    case 'pan': return checkPan(value);
    case 'passport': return checkPassport(value);
    case 'voter': return checkVoterId(value);
    case 'dl': return checkDrivingLicence(value);
    case 'ifsc': return checkIfsc(value);
    default: return OK;
  }
}

const slotId = (slot: Slot) => (slot.kind === 'saved' ? slot.ref.id : slot.id);
const isImageSlot = (slot: Slot) => (slot.kind === 'new' ? fileKindOf(slot.picked.name, slot.picked.mime) === 'image' : slot.ref.kind === 'image');

function SlotImage({ slot }: { slot: Slot }) {
  const { palette } = useTheme();
  const url = useFileUrl(slot.kind === 'saved' ? slot.ref : undefined);
  if (slot.kind === 'new' && fileKindOf(slot.picked.name, slot.picked.mime) === 'image') {
    return <Image cachePolicy={PAPER_IMAGE_CACHE} source={{ uri: slot.picked.uri }} style={styles.fileImage} contentFit="cover" />;
  }
  if (slot.kind === 'saved' && slot.ref.kind === 'image' && url) return <Image cachePolicy={PAPER_IMAGE_CACHE} source={{ uri: url }} style={styles.fileImage} contentFit="cover" />;
  if (slot.kind === 'saved') return <DocThumb templateId="custom" file={slot.ref} width={56} />;
  return (
    <View style={[styles.fileImage, styles.fileIcon, { backgroundColor: palette.surfaceAlt }]}>
      <Icon name="FileText" size={24} color="ink2" />
    </View>
  );
}

function FileTile({ slot, onRemove, onCrop, label, testID }: { slot: Slot; onRemove: () => void; onCrop?: () => void; label: string; testID?: string }) {
  const tap = useLargeTap();
  const fades = useFades();
  const { palette } = useTheme();
  const name = slot.kind === 'saved' ? slot.ref.name : slot.picked.name;
  const size = slot.kind === 'saved' ? slot.ref.size : slot.picked.size;
  return (
    <Animated.View entering={fades ? FadeIn.duration(180) : undefined} layout={fades ? LinearTransition.duration(200) : undefined} style={[styles.fileTile, { borderColor: palette.line, backgroundColor: palette.surface }]} testID={testID}>
      <SlotImage slot={slot} />
      <View style={styles.flex}>
        <T variant="smallStrong" numberOfLines={1}>{label}</T>
        <T variant="small" color="ink2" numberOfLines={1}>{name}{size ? ` · ${formatBytes(size)}` : ''}</T>
      </View>
      {onCrop ? (
        <Pressable onPress={onCrop} accessibilityRole="button" accessibilityLabel={`Crop ${label}`} hitSlop={6} style={[styles.cropButton, tap, { backgroundColor: palette.accentSoft }]} testID={testID ? `${testID}-crop` : undefined}>
          <Icon name="Crop" size={16} color="accent" />
          <T variant="smallStrong" color="accent">Crop</T>
        </Pressable>
      ) : null}
      <Pressable onPress={onRemove} accessibilityRole="button" accessibilityLabel={`Remove ${label}`} hitSlop={10} style={styles.remove}>
        <Icon name="X" size={20} color="ink2" />
      </Pressable>
    </Animated.View>
  );
}

/** A page that has been chosen and is not here yet: the phone is making it smaller, or fetching it. */
function ComingTile({ onStop }: { onStop: () => void }) {
  const fades = useFades();
  const { palette } = useTheme();
  return (
    <Animated.View entering={fades ? FadeIn.duration(180) : undefined} accessibilityLiveRegion="polite" style={[styles.fileTile, { borderColor: palette.line, backgroundColor: palette.surface }]} testID="file-coming">
      <View style={[styles.fileImage, styles.fileIcon, { backgroundColor: palette.surfaceAlt }]}>
        <ActivityIndicator color={palette.accent} />
      </View>
      <View style={styles.flex}>
        <T variant="smallStrong">Getting it ready</T>
        <T variant="small" color="ink2">Big photos and files from Drive take a few seconds.</T>
      </View>
      <Pressable onPress={onStop} accessibilityRole="button" accessibilityLabel="Stop waiting for it" hitSlop={10} style={styles.remove} testID="file-coming-stop">
        <Icon name="X" size={20} color="ink2" />
      </Pressable>
    </Animated.View>
  );
}

/**
 * In a form that Android had closed behind the camera or a picker, and that is back: brings in the photo or
 * the files, and says what happened. After the PIN: until then the draft stays, should Android close Almari again.
 */
function BroughtBack({ draft, onFiles }: { draft: PaperDraft; onFiles: (files: PickedFile[]) => Promise<void> }) {
  const locked = useLockInFront();
  useEffect(() => takeLate(draft, onFiles), [draft, onFiles]);
  useEffect(() => {
    if (locked || !claimDraft(draft)) return;
    void (async () => {
      const photo = await photoTaken(draft).catch(() => undefined);
      if (photo) await onFiles([photo]);
      await dropDraft();
      toast(photo ? 'Android had closed Almari. Your form and the photo are back.' : 'Android had closed Almari. Your form is back; add the page again if it is missing.', { tone: 'info' });
    })();
  }, [locked, draft, onFiles]);
  return null;
}

/** Version labels as one swipeable line of chips, plus a field for any other name. */
function VersionLabel({ template, value, onChange, taken }: { template: Template; value: string; onChange: (v: string) => void; taken: string[] }) {
  const options = versionLabelsFor(template).filter((l) => !taken.includes(l.toLowerCase()));
  return (
    <View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.labelScroller} contentContainerStyle={styles.labelRow}>
        {options.map((l) => <Chip key={l} label={l} selected={value === l} onPress={() => onChange(value === l ? '' : l)} testID={`version-label-${l}`} />)}
      </ScrollView>
      <TextField label="Name this version" value={value} onChangeText={onChange} placeholder="Masked, PVC card, attested copy" max={40} required testID="version-label" />
    </View>
  );
}

export default function AddDocument() {
  const tap = useLargeTap();
  const params = useLocalSearchParams<{
    template?: string; owner?: string; category?: string; id?: string; renew?: string;
    /** Adding a version to the document `id` ("new"), or editing one version's pages. */
    version?: string;
    vehicle?: string; account?: string;
    /** Open where the paper's number is typed (from "Not saved yet" on a person's page). */
    field?: 'number';
    /** A form that Android closed behind its camera or picker, opened again (lib/paper-draft). */
    draft?: string;
  }>();
  const ctx = useCtx();
  const { palette } = useTheme();
  const navigation = useNavigation();
  const saveDocument = useApp((s) => s.saveDocument);
  const addDocVersion = useApp((s) => s.addDocVersion);
  const existing = ctx && params.id ? ctx.family.documents.find((d) => d.id === params.id && !d.deletedAt) : undefined;
  const renew = params.renew === '1';
  const addingVersion = !!existing && params.version === 'new';
  const editVersion = existing && params.version && params.version !== 'new' ? params.version : MAIN_VERSION;

  const [draft] = useState(() => draftFor(params.draft));
  const held = draft?.form as Held | undefined;
  /** False once Android has thrown this page away behind a picker. */
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => {
      here.current = false;
    };
  }, []);
  const [template, setTemplate] = useState<Template | undefined>(
    held ? getTemplate(held.template) : existing ? getTemplate(existing.templateId) : params.template ? getTemplate(params.template) : undefined,
  );
  const account = ctx && params.account ? ctx.family.bankAccounts.find((a) => a.id === params.account && !a.deletedAt) : undefined;
  const [ownerId, setOwnerId] = useState<string>(held?.ownerId ?? (existing ? existing.ownerId ?? FAMILY : params.owner ?? account?.ownerId ?? ctx?.viewerId ?? FAMILY));
  const [slots, setSlots] = useState<Slot[]>(
    held ? held.slots.filter((s) => s.kind === 'saved' || stillThere(s.picked.uri))
      : existing && !renew && !addingVersion ? versionFiles(existing, editVersion).map((ref) => ({ kind: 'saved' as const, ref })) : [],
  );
  const [vehicleId, setVehicleId] = useState<string | undefined>(held ? held.vehicleId : existing?.vehicleId ?? params.vehicle);
  const [accountId, setAccountId] = useState<string | undefined>(held ? held.accountId : existing?.accountId ?? account?.id);
  const [title, setTitle] = useState(held?.title ?? existing?.title ?? '');
  const [titleEdited, setTitleEdited] = useState(held?.titleEdited ?? !!existing);
  /** What the number can be filled in from. A paper saved before keeps its number when it goes to someone else: it is the paper's own. */
  const source: NumberSource = { template, ownerId: existing || ownerId === FAMILY ? undefined : ownerId, accountId, vehicleId };
  const filledNumber = ctx ? knownNumber(ctx.family, source) : '';
  const [initialNumber] = useState(existing?.number ?? filledNumber);
  const [number, setNumber] = useState(held?.number ?? initialNumber);
  const [issueDate, setIssueDate] = useState<string | undefined>(held ? held.issueDate : renew ? undefined : existing?.issueDate);
  const [expiryDate, setExpiryDate] = useState<string | undefined>(held ? held.expiryDate : renew ? undefined : existing?.expiryDate);
  // A date typed only halfway, kept while its boxes are put away (More closed).
  const [halfDates, setHalfDates] = useState<Held['halfDates']>(held?.halfDates ?? {});
  const [original, setOriginal] = useState(held?.original ?? existing?.original ?? '');
  const [nominee, setNominee] = useState(held?.nominee ?? existing?.nominee ?? '');
  // What was read belongs to the photo and the kind of paper it was read for (`of`).
  const [photoRead, setPhotoRead] = useState<{ of: string; state: 'reading' | 'done' | 'failed'; suggestion?: Suggestion }>();
  const [dateKey, setDateKey] = useState(0);
  const [description, setDescription] = useState(held?.description ?? existing?.description ?? '');
  const [onlyMe, setOnlyMe] = useState(held?.onlyMe ?? existing?.onlyMe ?? false);
  const [versionLabel, setVersionLabel] = useState(held?.versionLabel ?? '');
  const [tried, setTried] = useState(false);
  const saveAnyway = useSaveAnyway();
  const [saving, setSaving] = useState(false);
  const [fileError, setFileError] = useState<string>();
  const [cropping, setCropping] = useState<{ slot: string; uri: string; name: string }>();
  const coming = usePagesComing();
  const [vehicleSheet, setVehicleSheet] = useState(false);
  const [moreOpen, setMoreOpen] = useState(held?.moreOpen ?? (params.field === 'number' || (!!existing && countFilled(existing.number, existing.issueDate, existing.expiryDate, existing.nominee, existing.original) > 0)));
  // What Back would lose (re-test N27). Choices the screen makes itself are not counted: the kind of
  // paper, whose it is (for a new one), a number the form filled in, the suggested title.
  const leave = useLeaveGuard({
    files: slots.map((s) => (s.kind === 'saved' ? s.ref : s.id)),
    coming: coming.waiting || undefined,
    title: titleEdited ? title : '',
    number: sameWords(number, initialNumber) || sameWords(number, filledNumber) ? '' : number,
    issueDate, expiryDate, halfDates, original, nominee, description, onlyMe, versionLabel,
    ...(existing ? { ownerId, vehicleId, accountId } : {}),
  }, true, undefined, !!draft);

  if (!ctx) return <Redirect href="/" />;
  const { family, viewerId } = ctx;
  const members = family.members.filter((m) => m.status !== 'memorial');
  // The number the form filled in goes with what it came from (the person, the account, the vehicle, the kind of paper).
  const follow = (next: Partial<NumberSource>, now = family) => setNumber((n) => refill(n, filledNumber, knownNumber(now, { ...source, ...next })));
  const changeOwner = (next: string) => {
    if (next === ownerId) return;
    follow({ ownerId: existing || next === FAMILY ? undefined : next, accountId: undefined });
    setAccountId(undefined); // the account is that person's
    setOwnerId(next);
  };
  const pickAccount = (next: string | undefined) => {
    follow({ accountId: next });
    setAccountId(next);
  };
  const pickVehicle = (next: string | undefined, now = family) => {
    follow({ vehicleId: next }, now);
    setVehicleId(next);
  };

  if (!template) {
    return (
      <Screen title="What are you adding?" testID="doc-new-pick">
        <TemplatePicker
          initialCategory={params.category as CategoryId | undefined}
          ownerId={ownerId === FAMILY ? undefined : ownerId}
          onPick={(t, memberId) => {
            setTemplate(t);
            // "Kabir's Aadhaar" is Kabir's: it opened for the person holding the phone (23 Dec 2026).
            const who = scopeOfTemplate(t) === 'common' ? FAMILY : memberId ?? (ownerId === FAMILY ? params.owner ?? viewerId : ownerId);
            setOwnerId(who);
            // The profile already knows this number (PAN, Aadhaar): fill it in.
            follow({ template: t, ownerId: who === FAMILY ? undefined : who });
          }}
        />
        {leave.sheet}
      </Screen>
    );
  }

  const common = template.id !== 'custom' && scopeOfTemplate(template) === 'common';
  const effectiveOwner = common || ownerId === FAMILY ? undefined : ownerId;
  const owner = effectiveOwner ? findMember(family, effectiveOwner) : undefined;
  // The number of a private paper stays off the profile (app-store, saveDocument).
  const onProfile = seenByWholeFamily(family, { ownerId: effectiveOwner, onlyMe: effectiveOwner === viewerId && onlyMe });
  const vehicle = template.perVehicle ? findVehicle(family, vehicleId) : undefined;
  const vehicles = template.perVehicle ? vehiclesOf(family) : [];
  const ownerAccounts = template.perAccount && effectiveOwner ? visibleTo(family, viewerId, family.bankAccounts).filter((a) => a.ownerId === effectiveOwner) : [];
  const linkedAccount = template.perAccount ? ownerAccounts.find((a) => a.id === accountId) ?? (account && account.id === accountId ? account : undefined) : undefined;

  // The same one-per-person paper already saved for this person (or this vehicle): this becomes a version of it.
  const twin = addingVersion ? existing : existingUnique(family, viewerId, template.id, effectiveOwner, { exceptId: existing?.id, vehicleId });
  const versionMode = addingVersion || (!existing && !!twin);
  // Editing clashes only when it moves the paper to someone (or a vehicle) that already has one;
  // papers saved twice before the rule can still be edited, and merged from their page.
  const editingClash = !!existing && !addingVersion && !!twin
    && (effectiveOwner !== existing.ownerId || (!!template.perVehicle && vehicleId !== existing.vehicleId));

  const suggestedTitle = (() => {
    if (vehicle) return vehicleDocTitle(vehicle, template.id).slice(0, LIMITS.docTitle);
    if (linkedAccount && template.short) {
      const base = `${bankShortName(linkedAccount.bank)} ${template.short}`;
      return (owner && owner.id !== viewerId ? `${displayName(owner)}’s ${base}` : base).slice(0, LIMITS.docTitle);
    }
    if (owner) return `${owner.id === viewerId ? 'My' : `${displayName(owner)}’s`} ${template.id === 'custom' ? 'document' : nameInSentence(template.name)}`.slice(0, LIMITS.docTitle);
    return template.id === 'custom' ? '' : template.name.slice(0, LIMITS.docTitle);
  })();
  const shownTitle = titleEdited ? title : suggestedTitle;
  const takenLabels = twin ? docVersions(twin).map((v) => v.label.toLowerCase()) : [];
  const labelClash = versionMode && versionLabel.trim() && takenLabels.includes(versionLabel.trim().toLowerCase());

  const checks = {
    title: checkDocTitle(shownTitle),
    description: checkDocDescription(description),
    number: numberCheck(template, number),
    files: slots.length ? OK : ({ level: 'error', message: 'Add a photo or file of the document' } as Check),
    label: !versionLabel.trim() ? ({ level: 'error', message: 'Name this version, so it can be told apart' } as Check) : OK,
  };

  const firstImage = slots.find(isImageSlot);
  const readOf = firstImage ? `${slotId(firstImage)} ${template.id}` : '';
  const ocr = photoRead?.of === readOf ? photoRead : undefined;
  const readPhoto = async () => {
    if (!firstImage) return;
    const now = (state: 'done' | 'failed', suggestion?: Suggestion) => setPhotoRead((r) => (r?.of === readOf ? { of: readOf, state, suggestion } : r));
    setPhotoRead({ of: readOf, state: 'reading' });
    try {
      const uri = firstImage.kind === 'new' ? firstImage.picked.uri : await fileUrl(firstImage.ref);
      const result = uri ? await recognize(uri) : null;
      if (!result) return now('failed');
      now('done', suggestFor(template.number?.kind, extractFromText(result.text), !!template.expiry));
    } catch {
      now('failed');
    }
  };

  const openCrop = async (index: number) => {
    const slot = slots[index];
    if (!slot || !isImageSlot(slot)) return;
    const uri = slot.kind === 'new' ? slot.picked.uri : await fileUrl(slot.ref);
    if (!uri) return toast('Could not open this photo', { tone: 'warn' });
    setCropping({ slot: slotId(slot), uri, name: slot.kind === 'new' ? slot.picked.name : slot.ref.name });
  };

  const holds: Held = {
    template: template.id, ownerId, slots, vehicleId, accountId, title, titleEdited, number, issueDate, expiryDate, halfDates,
    original, nominee, description, onlyMe, versionLabel, moreOpen,
  };
  const openedWith = Object.fromEntries(Object.entries(params).filter((p): p is [string, string] => typeof p[1] === 'string' && p[0] !== 'draft'));

  type Pick = (limit: number, onBack: () => void) => Promise<PickResult>;
  /** The picker, with the form written down behind it (lib/paper-draft). */
  const keeping = (pick: Pick, camera = false): Pick => (limit, onBack) =>
    withDraft({ camera, familyId: family.id, viewerId, params: openedWith, form: holds }, () => here.current, (back) => pick(limit, () => {
      back();
      onBack();
    }));

  const addFile = async (pick: Pick, fromCamera = false) => {
    setFileError(undefined);
    const room = MAX_PAGES - slots.length;
    if (room <= 0) return setFileError(`Up to ${MAX_PAGES} pages or sides per document`);
    const page = coming.expect();
    try {
      const result = await pick(room, () => coming.begin(page));
      if (!result) return;
      if ('denied' in result) return setFileError('Camera permission is off. Turn it on in phone settings, or pick a photo instead.');
      // Nobody waits for it any more: its unlocked copies go.
      const unwanted = () => forgetCopies(result.files.map((f) => f.uri));
      if (!coming.wanted(page)) return unwanted();
      coming.begin(page);
      const good: Slot[] = [];
      let problem: string | undefined;
      const notes: string[] = [];
      for (const picked of result.files.slice(0, room)) {
        // Empty and fake files are turned away; HEIC becomes JPEG; a photo over the limit is made smaller.
        const prepared = await prepareFile(picked);
        if ('error' in prepared) {
          problem = problem ?? `${picked.name}: ${prepared.error}`;
          continue;
        }
        const file = prepared.file;
        if (prepared.note) notes.push(prepared.note);
        const check = checkFile({ name: file.name, size: file.size, mime: file.mime });
        if (check.level === 'error') problem = problem ?? `${file.name}: ${check.message}`;
        else good.push({ kind: 'new', id: newId(), picked: file });
      }
      if (!coming.wanted(page)) return unwanted();
      if (notes.length) toast(notes.length === 1 ? notes[0] : `Made ${notes.length} photos smaller to fit the 10 MB limit`);
      // More picked than there is room for: say so, rather than drop them quietly.
      const left = result.files.length - room;
      const leftOut = left > 0 ? `Only ${MAX_PAGES} pages per document; ${left} not added.` : undefined;
      if (good.length) {
        setSlots((s) => [...s, ...good].slice(0, MAX_PAGES));
        // A photo just taken nearly always has the table around it: straight to cropping.
        if (fromCamera && good[0].kind === 'new' && fileKindOf(good[0].picked.name, good[0].picked.mime) === 'image') {
          setCropping({ slot: good[0].id, uri: good[0].picked.uri, name: good[0].picked.name });
        }
      }
      const shown = problem ? (result.files.length > 1 ? `${problem.replace(/\.$/, '')}. The others were added.` : problem.replace(/^[^:]+: /, '')) : undefined;
      if (shown || leftOut) setFileError([shown, leftOut].filter(Boolean).join(' '));
    } catch {
      // A tablet or Chromebook may have no camera at all: the camera is optional for installing Almari.
      if (coming.wanted(page)) setFileError(fromCamera ? 'The camera could not open. Pick a photo or a file instead.' : 'Could not open that file. Try another, or a photo of it.');
    } finally {
      coming.end(page);
    }
  };

  /** Once saved (locked in the almari), the unlocked copies the pages were picked into go (re-test N14). */
  const forgetPickedCopies = () => forgetCopies(slots.flatMap((slot) => (slot.kind === 'new' ? [slot.picked.uri] : [])));

  /** Locks and stores the picked files; saved ones pass through unchanged. */
  const storeSlots = async (versionId?: string): Promise<FileRef[]> => {
    const files: FileRef[] = [];
    for (const slot of slots) {
      if (slot.kind === 'saved') {
        files.push(versionId && versionId !== MAIN_VERSION ? { ...slot.ref, versionId } : slot.ref);
        continue;
      }
      const kind = fileKindOf(slot.picked.name, slot.picked.mime) ?? 'doc';
      const ref: FileRef = { id: slot.id, name: slot.picked.name, mime: slot.picked.mime ?? 'application/octet-stream', size: slot.picked.size ?? 0, kind };
      if (versionId && versionId !== MAIN_VERSION) ref.versionId = versionId;
      // Papers of a real family are locked with their own key before they are stored or uploaded.
      if (!family.isSample) {
        await initCrypto();
        ref.key = toB64(randomKey());
        ref.familyId = family.id;
      }
      await saveFile(ref, slot.picked);
      files.push(ref);
    }
    return files;
  };

  const saveVersion = async () => {
    setTried(true);
    if (!twin) return;
    // The message sits by the field; the toast says it wherever the screen is scrolled.
    const problem = [checks.files, checks.label].find((c) => c.level === 'error');
    if (problem) return toast(problem.message ?? 'Something is missing', { tone: 'warn' });
    if (docVersions(twin).length >= MAX_VERSIONS) return toast(`Up to ${MAX_VERSIONS} versions of one paper. Remove an old one first.`, { tone: 'warn' });
    setSaving(true);
    try {
      const files = await storeSlots();
      const vid = addDocVersion(twin.id, versionLabel.trim(), files);
      haptic.success();
      toast(`Saved as a new version of ${twin.title}`, { tone: 'success' });
      leave.allow();
      router.replace({ pathname: '/doc/[id]', params: { id: twin.id, version: vid ?? MAIN_VERSION } });
      forgetPickedCopies();
    } catch {
      toast('Could not save the file. Is the phone out of space?', { tone: 'warn' });
    } finally {
      setSaving(false);
    }
  };

  const save = async () => {
    // A page still on its way would be left out of the paper, without a word (23 Dec 2026).
    if (coming.any()) return toast('A page is still on its way. One moment.', { tone: 'info' });
    if (versionMode) return saveVersion();
    setTried(true);
    if (checks.files.level === 'error') setFileError(undefined);
    const problem = [checks.files, checks.title, checks.description].find((c) => c.level === 'error');
    if (problem) return toast(problem.message ?? 'Something is missing', { tone: 'warn' });
    // A date typed halfway: say so, and show it. Only a date this kind of paper has: another kind's boxes are not on the page.
    const half = (template.issueDate && halfDates.issue && `Issued on: ${halfDates.issue.why}`) || (template.expiry && halfDates.expiry && `${template.expiry.label}: ${halfDates.expiry.why}`);
    if (half) {
      setMoreOpen(true);
      return toast(half, { tone: 'warn' });
    }
    if (editingClash && twin) {
      return toast(`${owner ? `${displayName(owner)} already has` : 'There is already'} ${nameInSentence(template.name)} saved. Open it and add this as a version.`, { tone: 'warn' });
    }
    // A number saved before and left as it was is not asked about again (a stored typo never blocks other edits).
    const numberCheck = existing && number === initialNumber ? OK : checks.number;
    saveAnyway.confirm([[template.number?.label ?? 'Number', numberCheck]], () => void commit());
  };

  const commit = async () => {
    setSaving(true);
    // A new paper keeps only what its kind asks for. A date typed for a rent agreement, before it was
    // changed to a certificate, was saved out of sight and reminded everyone (23 Dec 2026).
    const keep = {
      number: existing || template.number ? number.trim() || undefined : undefined,
      issueDate: existing || template.issueDate ? issueDate : undefined,
      expiryDate: existing || template.expiry ? expiryDate : undefined,
    };
    try {
      const pages = await storeSlots(editVersion);
      // Editing one version's pages leaves the other versions as they are.
      const others = existing && !renew ? existing.files.filter((f) => (f.versionId ?? MAIN_VERSION) !== editVersion) : existing ? existing.files.filter((f) => f.versionId) : [];
      const files = editVersion === MAIN_VERSION ? [...pages, ...others] : [...others, ...pages];
      const id = saveDocument({
        id: existing?.id,
        templateId: template.id,
        title: shownTitle.trim(),
        description: description.trim() || undefined,
        scope: effectiveOwner ? 'personal' : 'common',
        ownerId: effectiveOwner,
        onlyMe: effectiveOwner === viewerId ? onlyMe : false,
        ...keep,
        original: original.trim() || undefined,
        nominee: template.nominee ? nominee.trim() || undefined : undefined,
        // As picked, or as it was: an account only its owner can see, or a deleted vehicle, is not
        // offered here, and saving another change must not take the paper out of it.
        vehicleId: template.perVehicle ? vehicleId : undefined,
        accountId: template.perAccount ? accountId : undefined,
        files,
      });
      haptic.success();
      const to = keepsToThemselves(family, viewerId, effectiveOwner);
      if (to) {
        leave.allow();
        leaveHandedOver(to, navigation.getState(), existing?.id);
        return forgetPickedCopies();
      }
      const renewedLine = keep.expiryDate ? 'Renewed. The reminder starts again.' : 'Renewed. Add its new date under More to get a reminder.';
      toast(existing ? (renew ? renewedLine : 'Saved') : 'Saved. Safe in the almari.', { tone: 'success' });
      leave.allow();
      router.replace(`/doc/${id}`);
      forgetPickedCopies();
      // A date that will remind them: the moment to ask for notifications, once.
      if (keep.expiryDate && !family.isSample) void askOnceForReminders();
    } catch {
      toast('Could not save the file. Is the phone out of space?', { tone: 'warn' });
    } finally {
      setSaving(false);
    }
  };

  const moreSummary = [
    template.number?.label,
    template.issueDate ? 'issue date' : undefined,
    template.expiry ? `${template.expiry.label.toLowerCase()} (for reminders)` : undefined,
    template.nominee ? 'nominee' : undefined,
    'where the original is kept',
  ].filter(Boolean).join(', ').replace(/^./, (c) => c.toUpperCase());
  const sideLabel = (i: number) => (template.sides === 2 ? (i === 0 ? 'Front' : i === 1 ? 'Back' : `Page ${i + 1}`) : slots.length > 1 ? `Page ${i + 1}` : slots[i] && isImageSlot(slots[i]) ? 'Photo' : 'File');
  const category = getCategory(template.category);
  const editingLabel = existing && editVersion !== MAIN_VERSION ? docVersions(existing).find((v) => v.id === editVersion)?.label : undefined;

  const screenTitle = addingVersion && existing ? 'Add a version'
    : versionMode && twin ? `Another ${nameInSentence(template.name)}`
      : renew ? `Renewed ${existing?.title ?? template.name}`
        : existing ? (editingLabel ? `Edit ${editingLabel}` : 'Edit document')
          : template.name;

  const files = (
    <Section title={template.sides === 2 ? 'Photo of the front, then the back' : 'Photo or file'} required>
      {slots.map((slot, i) => (
        <FileTile
          key={slotId(slot)}
          slot={slot}
          label={sideLabel(i)}
          testID={`file-${i}`}
          onCrop={isImageSlot(slot) ? () => void openCrop(i) : undefined}
          onRemove={() => setSlots((s) => s.filter((_, j) => j !== i))}
        />
      ))}
      {coming.waiting ? <ComingTile onStop={coming.drop} /> : null}
      {slots.length < MAX_PAGES ? (
        <ButtonRow style={styles.pickRow}>
          <Button label="Camera" icon="Camera" variant="secondary" size="md" disabled={coming.waiting} onPress={() => addFile(keeping(pickFromCamera, true), true)} testID="pick-camera" />
          <Button label="Photos" icon="Image" variant="secondary" size="md" disabled={coming.waiting} onPress={() => addFile(keeping(pickFromPhotos))} testID="pick-photos" />
          <Button label="Files" icon="Folder" variant="secondary" size="md" disabled={coming.waiting} onPress={() => addFile(keeping(pickFromFiles))} testID="pick-files" />
        </ButtonRow>
      ) : null}
      {fileError ? <T variant="small" color="sindoor">{fileError}</T> : tried && checks.files.level === 'error' ? <T variant="small" color="sindoor">{checks.files.message}</T> : (
        <T variant="small" color="ink3">
          Up to {MAX_PAGES} pages, several at once from Photos or Files. Photos, PDF, Word, Excel, up to 10 MB each. Tap Crop on a photo to trim it. Got it on WhatsApp or DigiLocker? Save it to this device first, then pick it from Files.
        </T>
      )}
    </Section>
  );

  const cropper = (
    <>
      <Cropper
        visible={!!cropping}
        uri={cropping?.uri}
        name={cropping?.name ?? 'photo.jpg'}
        cardShaped={template.shape === 'card'}
        onClose={() => setCropping(undefined)}
        onDone={(result) => {
          const at = cropping?.slot;
          setCropping(undefined);
          if (!result || !at) return;
          haptic.success();
          setSlots((s) => s.map((slot) => (slotId(slot) === at ? { kind: 'new', id: newId(), picked: result } : slot)));
        }}
        testID="cropper"
      />
      {draft ? <BroughtBack draft={draft} onFiles={(files) => addFile(async () => ({ files }), draft.camera)} /> : null}
    </>
  );

  // ------------------------------------------------ a version of a paper already saved
  if (versionMode && twin) {
    const twinOwner = findMember(family, twin.ownerId);
    return (
      <Screen
        title={screenTitle}
        subtitle={twin.title}
        footer={<Button label="Save as a new version" icon="Layers" onPress={save} loading={saving || coming.waiting} testID="doc-save" />}
        testID="doc-version"
      >
        {!addingVersion && !common ? (
          <Section title="For whom" required>
            <MemberPicker members={members} value={[ownerId]} onChange={(v) => changeOwner(v[0] ?? viewerId)} testID="owner" />
          </Section>
        ) : null}
        <Card style={styles.twin}>
          <View style={styles.twinHead}>
            <DocThumb templateId={twin.templateId} file={versionFiles(twin)[0] ?? twin.files[0]} width={64} />
            <View style={styles.flex}>
              <T variant="bodyStrong">{addingVersion ? twin.title : `${twinOwner && twinOwner.id !== viewerId ? `${displayName(twinOwner)} has` : vehicle ? `${vehicle.name} has` : 'You have'} this paper saved`}</T>
              <T variant="small" color="ink2">
                {docVersions(twin).map((v) => v.label).join(' · ')}
              </T>
            </View>
          </View>
          {!addingVersion ? (
            <T variant="small" color="ink2">
              A person has one {nameInSentence(template.name)}{template.perVehicle ? ' per vehicle' : ''}. What you add now is kept with it as another version, like a masked copy or the PVC card.
            </T>
          ) : null}
          {!addingVersion ? (
            <View style={styles.links}>
              <Pressable onPress={() => router.replace(`/doc/${twin.id}`)} accessibilityRole="button" style={[styles.link, tap]} testID="open-twin">
                <T variant="smallStrong" color="accent">Open the saved one</T>
                <Icon name="ChevronRight" size={16} color="accent" />
              </Pressable>
              {template.perVehicle ? (
                <Pressable onPress={() => pickVehicle(undefined)} accessibilityRole="button" style={[styles.link, tap]} testID="other-vehicle">
                  <T variant="smallStrong" color="accent">It is another vehicle’s</T>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </Card>
        <VersionLabel template={template} value={versionLabel} onChange={setVersionLabel} taken={takenLabels} />
        {labelClash ? <T variant="small" color="haldi" style={styles.clash}>There is already a version called that; this one gets a number after it.</T> : null}
        {tried && checks.label.level === 'error' ? <T variant="small" color="sindoor" style={styles.clash}>{checks.label.message}</T> : null}
        {files}
        {cropper}
        {leave.sheet}
      </Screen>
    );
  }

  // ------------------------------------------------ a new paper, or editing one
  return (
    <Screen
      title={screenTitle}
      subtitle={category.id === 'other' ? 'Something else' : category.name}
      footer={<Button label={renew ? 'Save the renewed copy' : 'Save'} onPress={save} loading={saving || coming.waiting} testID="doc-save" />}
      testID="doc-new"
    >
      {!existing ? (
        <Pressable
          onPress={() => {
            follow({ template: undefined });
            setTemplate(undefined);
          }}
          accessibilityRole="button"
          style={styles.change}
        >
          <DocMark templateId={template.id} size={36} />
          <T variant="smallStrong" color="accent" style={styles.shrink}>Change what you are adding</T>
        </Pressable>
      ) : null}

      {template.perVehicle ? (
        <Section title="Which vehicle?">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.pickScroller} contentContainerStyle={styles.pickLine}>
            {vehicles.map((v) => {
              const on = v.id === vehicle?.id;
              return (
                <VehicleChip key={v.id} name={v.name} number={v.number} selected={on} onPress={() => {
                  haptic.tap();
                  pickVehicle(on ? undefined : v.id);
                }} testID={`pick-vehicle-${v.id}`} />
              );
            })}
            <Chip label={vehicles.length ? 'New vehicle' : 'Add the vehicle'} icon="Plus" onPress={() => setVehicleSheet(true)} testID="pick-vehicle-new" />
          </ScrollView>
          {!vehicles.length ? <T variant="small" color="ink3">Each vehicle keeps its own RC, insurance, PUC and bills.</T> : null}
        </Section>
      ) : common ? (
        <Card style={styles.commonNote}>
          <Icon name="Users" size={20} color="inland" />
          <T variant="small" color="ink2" style={styles.flex}>Family papers. Everyone in {family.name} can see them.</T>
        </Card>
      ) : null}

      {!common ? (
        <Section title="For whom" required>
          <MemberPicker members={members} value={[ownerId]} onChange={(v) => changeOwner(v[0] ?? viewerId)} allowFamily={template.id === 'custom'} testID="owner" />
          <HandOverNote family={family} viewerId={viewerId} ownerId={effectiveOwner} />
        </Section>
      ) : null}

      {template.perAccount && ownerAccounts.length ? (
        <Section title="Which account?">
          <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={styles.pickScroller} contentContainerStyle={styles.pickLine}>
            {ownerAccounts.map((a) => {
              const on = a.id === linkedAccount?.id;
              return (
                <Pressable
                  key={a.id}
                  onPress={() => {
                    haptic.tap();
                    pickAccount(on ? undefined : a.id);
                  }}
                  accessibilityRole="radio"
                  accessibilityState={{ selected: on }}
                  style={[styles.accountChip, { borderColor: on ? palette.accent : palette.line, backgroundColor: on ? palette.accentSoft : palette.surface }]}
                  testID={`pick-account-${a.id}`}
                >
                  <BankMark bank={a.bank} size={28} />
                  <View>
                    <T variant="smallStrong" numberOfLines={1}>{bankShortName(a.bank)}</T>
                    <T variant="small" color="ink2">{maskTail(a.accountNumber)}</T>
                  </View>
                  {on ? <Icon name="CircleCheck" size={18} color="accent" /> : null}
                </Pressable>
              );
            })}
          </ScrollView>
        </Section>
      ) : null}

      {editingClash && twin ? (
        <Card style={styles.twin}>
          <T variant="bodyStrong" color="haldi">{owner ? `${displayName(owner)} already has` : 'There is already'} {nameInSentence(template.name)} saved</T>
          <T variant="small" color="ink2">A person keeps one, with its other copies as versions. Pick someone else, or open the saved one to add this there.</T>
          <Pressable onPress={() => router.push(`/doc/${twin.id}`)} accessibilityRole="button" style={[styles.link, tap]}>
            <T variant="smallStrong" color="accent">Open {twin.title}</T>
            <Icon name="ChevronRight" size={16} color="accent" />
          </Pressable>
        </Card>
      ) : null}

      {files}

      <TextField
        label="Title"
        value={shownTitle}
        onChangeText={(v) => {
          setTitleEdited(true);
          setTitle(v);
        }}
        max={LIMITS.docTitle}
        required
        check={checks.title}
        showCheck={tried}
        testID="doc-title"
      />

      <TextField label="Description" value={description} onChangeText={setDescription} max={LIMITS.docDescription} multiline check={checks.description} showCheck={tried} placeholder="Optional" testID="doc-description" />

      {effectiveOwner === viewerId ? (
        <Card style={styles.onlyMe}>
          <ToggleRow title="Only me" subtitle="Nobody else in the family sees this, whatever the family setting." value={onlyMe} onValueChange={setOnlyMe} testID="doc-only-me" />
        </Card>
      ) : null}

      {(template.number || template.expiry) && firstImage ? (
        <Card style={styles.ocr}>
          {OCR_AVAILABLE ? (
            <>
              <Button
                label={ocr?.state === 'reading' ? 'Reading the photo…' : template.number ? 'Read the number from the photo' : 'Read the dates from the photo'}
                icon="ScanLine"
                variant="secondary"
                size="md"
                loading={ocr?.state === 'reading'}
                onPress={readPhoto}
                testID="ocr-read"
              />
              {ocr?.state === 'done' && ocr.suggestion ? (
                <View style={styles.ocrFound}>
                  {ocr.suggestion.number ? (
                    <Chip testID="ocr-use-number" icon="Check" label={`Use ${ocr.suggestion.number}`} onPress={() => { setNumber(ocr.suggestion?.number ?? ''); setMoreOpen(true); }} />
                  ) : null}
                  {ocr.suggestion.expiryDate && template.expiry ? (
                    <Chip testID="ocr-use-expiry" icon="Check" label={`${template.expiry.label} ${formatDate(ocr.suggestion.expiryDate)}`} onPress={() => { setExpiryDate(ocr.suggestion?.expiryDate); setDateKey((k) => k + 1); setHalfDates((x) => ({ ...x, expiry: undefined })); setMoreOpen(true); }} />
                  ) : null}
                  {ocr.suggestion.issueDate && template.issueDate ? (
                    <Chip icon="Check" label={`Issued ${formatDate(ocr.suggestion.issueDate)}`} onPress={() => { setIssueDate(ocr.suggestion?.issueDate); setDateKey((k) => k + 1); setHalfDates((x) => ({ ...x, issue: undefined })); setMoreOpen(true); }} />
                  ) : null}
                  {!ocr.suggestion.number && !ocr.suggestion.expiryDate ? <T variant="small" color="ink2">No number found. A sharper, straight photo helps, or type it in.</T> : null}
                </View>
              ) : null}
              {ocr?.state === 'failed' ? <T variant="small" color="sindoor">Could not read the photo. Type the number in.</T> : null}
              <T variant="small" color="ink3">Read on this device. Check what it finds before saving.</T>
            </>
          ) : (
            <T variant="small" color="ink3">{OCR_UNAVAILABLE_REASON}</T>
          )}
        </Card>
      ) : null}

      <More
        summary={moreSummary}
        filled={countFilled(number, issueDate, expiryDate, nominee, original)}
        open={moreOpen}
        onToggle={setMoreOpen}
        testID="doc-more"
      >
        {template.number ? (
          <TextField
            label={template.number.label}
            value={number}
            onChangeText={setNumber}
            keyboardType={template.number.kind === 'aadhaar' || template.perAccount ? 'number-pad' : undefined}
            autoCapitalize={template.number.kind && template.number.kind !== 'aadhaar' ? 'characters' : 'none'}
            check={checks.number}
            helper={template.profileId ? `${onProfile ? 'Also fills' : 'Not copied to'} ${owner && owner.id !== viewerId ? `${displayName(owner)}’s` : 'your'} profile${onProfile ? '' : ', which the whole family reads'}` : linkedAccount && sameWords(number, linkedAccount.accountNumber) ? `From the ${bankShortName(linkedAccount.bank)} account` : undefined}
            testID="doc-number"
          />
        ) : null}
        {template.issueDate ? <DateField key={`issue-${dateKey}`} label="Issued on" value={issueDate} onChange={setIssueDate} past half={halfDates.issue} onHalf={(h) => setHalfDates((x) => ({ ...x, issue: h }))} testID="doc-issue" /> : null}
        {template.expiry ? (
          <DateField
            key={`expiry-${dateKey}`}
            label={template.expiry.label}
            value={expiryDate}
            onChange={setExpiryDate}
            half={halfDates.expiry}
            onHalf={(h) => setHalfDates((x) => ({ ...x, expiry: h }))}
            helper={template.expiry.rule?.months ? 'Reminders 9 and 3 months before, for visa rules' : 'Reminders 30, 7 and 1 day before'}
            testID="doc-expiry"
          />
        ) : null}
        {template.nominee ? (
          <TextField label="Nominee" value={nominee} onChangeText={setNominee} autoCapitalize="words" placeholder="Who receives it, as written on the form" helper="The money map flags accounts and policies without one" testID="doc-nominee" />
        ) : null}
        <MoreGroup title="Where is the original kept?">
          <View style={styles.chips}>
            {ORIGINAL_PLACES.map((p) => (
              <Chip key={p} label={p} selected={original === p} onPress={() => setOriginal(original === p ? '' : p)} />
            ))}
          </View>
          <TextField label="Or describe it" value={original} onChangeText={setOriginal} placeholder="Steel almari, top shelf, red file" max={80} testID="doc-original" />
        </MoreGroup>
      </More>
      {renew ? <T variant="small" color="ink2">The renewed copy replaces the old one. Its other versions stay as they are.</T> : null}
      {cropper}
      <VehicleSheet
        visible={vehicleSheet}
        onClose={() => setVehicleSheet(false)}
        family={family}
        onSaved={(id) => {
          // The vehicle was saved a moment ago: read it from the store, not from this render.
          const s = useApp.getState();
          pickVehicle(id, s.session.familyId ? s.families[s.session.familyId] : family);
        }}
      />
      {saveAnyway.sheet}
      {leave.sheet}
    </Screen>
  );
}

function VehicleChip({ name, number, selected, onPress, testID }: { name: string; number?: string; selected: boolean; onPress: () => void; testID?: string }) {
  const { palette } = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ selected }}
      accessibilityLabel={name}
      style={[styles.vehicleChip, { borderColor: selected ? palette.accent : palette.line, backgroundColor: selected ? palette.accentSoft : palette.surface }]}
      testID={testID}
    >
      <T variant="smallStrong" color={selected ? 'accent' : 'ink'} numberOfLines={1}>{name}</T>
      {number ? <NumberPlate number={number} size="sm" /> : null}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  shrink: { flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  change: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.xl },
  commonNote: { flexDirection: 'row', alignItems: 'center', gap: space.sm, marginBottom: space.xxl },
  pickRow: { gap: space.sm },
  fileTile: { flexDirection: 'row', alignItems: 'center', gap: space.md, padding: space.sm, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  fileImage: { width: 56, height: 56, borderRadius: radius.sm },
  fileIcon: { alignItems: 'center', justifyContent: 'center' },
  cropButton: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: space.md, minHeight: 34, borderRadius: radius.pill },
  remove: { padding: space.sm },
  onlyMe: { marginBottom: space.lg },
  ocr: { gap: space.sm, marginBottom: space.lg },
  ocrFound: { flexDirection: 'row', flexWrap: 'wrap', gap: space.sm },
  twin: { gap: space.sm, marginBottom: space.xl },
  twinHead: { flexDirection: 'row', alignItems: 'center', gap: space.md },
  link: { flexDirection: 'row', alignItems: 'center', gap: 2, alignSelf: 'flex-start', minHeight: 36 },
  links: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space.lg },
  clash: { marginTop: -space.sm, marginBottom: space.lg },
  labelScroller: { marginHorizontal: -space.xl, marginBottom: space.md },
  labelRow: { gap: space.sm, paddingHorizontal: space.xl },
  pickScroller: { marginHorizontal: -space.xl },
  pickLine: { gap: space.sm, paddingHorizontal: space.xl, alignItems: 'center' },
  vehicleChip: { gap: 6, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1.2, minWidth: 120 },
  accountChip: { flexDirection: 'row', alignItems: 'center', gap: space.sm, paddingHorizontal: space.md, paddingVertical: space.sm, borderRadius: radius.md, borderWidth: 1.2 },
});
