/**
 * Every icon the app draws is named here, by what it means, so the same thing wears the same glyph
 * everywhere; nothing else imports `lucide-react` (the lint). Grey unless the icon names a kind or
 * a state; red only when it destroys.
 */
import type { Traced } from '@ctws/contracts'
import type { ComponentProps, ComponentType } from 'react'
import {
  Archive,
  ArrowDown,
  ArrowLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  ArrowUpRight,
  AtSign,
  Bell,
  BookOpen,
  BuildingComplex,
  Cake,
  CalendarClock,
  CalendarDays,
  CalendarOff,
  Camera,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  ChevronUp,
  ChevronsUpDown,
  Circle,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
  Clock,
  CloudCheck,
  CloudOff,
  Contact,
  Coffee,
  Copy,
  CornerDownRight,
  CornerUpLeft,
  Database,
  Ellipsis,
  ExternalLink,
  FileCode,
  Expand,
  Eye,
  EyeOff,
  FileText,
  Flag,
  Folder,
  FolderInput,
  FolderOpen,
  GitPullRequest,
  Globe,
  Heading,
  Handshake,
  History,
  Hourglass,
  Image,
  Inbox,
  Info,
  KeyRound,
  Keyboard,
  LayoutDashboard,
  Link,
  List,
  ListChecks,
  ListEnd,
  ListFilter,
  ListTree,
  Lock,
  LogIn,
  LogOut,
  Mail,
  Mailbox,
  MapPin,
  MessageSquare,
  MessagesSquare,
  Milestone,
  Moon,
  MoonStar,
  PanelLeftOpen,
  Maximize2,
  Paperclip,
  Pencil,
  Phone,
  PhoneIncoming,
  PhoneOutgoing,
  Pin,
  PinOff,
  Plus,
  Repeat,
  RotateCcwClock,
  RotateCw,
  Search,
  Send,
  Server,
  Settings,
  Settings2,
  ShieldAlert,
  Shapes,
  SlidersHorizontal,
  Split,
  SquareCheckBig,
  SquareKanban,
  StickyNote,
  Sun,
  SunMoon,
  Tag,
  Target,
  Timer,
  Trash2,
  TriangleAlert,
  Undo2,
  Unlink,
  Upload,
  UserRound,
  UserRoundCheck,
  UserRoundMinus,
  UserRoundPlus,
  UserRoundX,
  UsersRound,
  Video,
  X,
  Zap,
} from 'lucide-react'

export type IconComponent = ComponentType<ComponentProps<typeof Circle>>

/** The eight kinds, each in its own colour wherever it appears. */
export const KIND_ICON = {
  task: SquareCheckBig,
  meeting: CalendarClock,
  person: UserRound,
  reading: BookOpen,
  project: Folder,
  organisation: BuildingComplex,
  communication: MessagesSquare,
  note: StickyNote,
} as const satisfies Record<string, IconComponent>
export type Kind = keyof typeof KIND_ICON

/** Connecting one thing to another. */
export const LinkIcon = Link
/** An address on the web, and a reading that is one. */
export const WebAddressIcon = Globe
/** The project that is the inbox wears this instead of initials. */
export const InboxIcon = Inbox
/** The projects set aside: their count under the overview, their list in the sidebar. */
export const ArchiveIcon = Archive

/** Places, always grey. */
export const PLACE_ICON = {
  workbench: LayoutDashboard,
  today: Sun,
  calendar: CalendarDays,
  review: RotateCcwClock,
  search: Search,
  keys: Keyboard,
} as const satisfies Record<string, IconComponent>

export const NewIcon = Plus
/** A project's two views, and the menu of what else can be done to it. */
export const TreeIcon = ListTree
export const BoardIcon = SquareKanban
/** The board's two ways to make its columns: by status, by stage. */
export const ByStatusIcon = CircleDashed
export const ByStageIcon = Milestone
/** A list by the kind of thing. */
export const ByKindIcon = Shapes
/** Nothing done to it for days. */
export const UntouchedIcon = Timer
/** A stage folded to a strip at the board's right edge, or shown as a column. */
export const FoldStageIcon = PanelLeftOpen
/** A sent message awaiting a reply by a day, on a card on the board by stage. */
export const FollowUpIcon = Hourglass
export const MoreIcon = Ellipsis
/**
 * A web link by the service its address names: the shape says what kind of place it is, and it
 * stays grey, so it is never read as a state or a kind.
 */
export const WEB_LINK_ICON = {
  'github-pr': GitPullRequest,
  'github-issue': GitPullRequest,
  github: GitPullRequest,
  'google-doc': FileText,
  'google-sheet': FileText,
  'google-slides': FileText,
  'google-drive': FolderOpen,
  overleaf: FileCode,
  figma: FileText,
  web: Globe,
} as const satisfies Record<string, IconComponent>
export const CloseIcon = X
/** Editing what is being read, in place. */
export const EditIcon = Pencil
export const OpenFullIcon = Maximize2
/** Along a list, from a panel over it. */
export const PreviousIcon = ChevronUp
export const NextIcon = ChevronDown
export const ExpandIcon = ChevronDown
export const FullScreenIcon = Expand
export const CollapseIcon = ChevronRight
/** One step back or on: a month, a year. */
export const BackIcon = ChevronLeft
export const ForwardIcon = ChevronRight
/** The phone's row over the keyboard. */
export const FORMAT_ICON = {
  heading: Heading,
  list: List,
  task: ListChecks,
  mention: AtSign,
  link: Link,
  makeTask: Plus,
  undo: Undo2,
} as const satisfies Record<string, IconComponent>
/** A note pinned to the top of the list: one switch, on and off. */
export const PinIcon = Pin
/** Taking a web link out of its project's head. */
export const UnpinIcon = PinOff
/** A folder of notes; a closed one is a project's. */
export const NoteFolderIcon = FolderOpen
/** A thing's own page, out of a row. */
export const OpenPageIcon = ArrowUpRight
/** Its address, to the clipboard. */
export const CopyLinkIcon = Copy
/** A text that could not be saved, to the clipboard. */
export const CopyTextIcon = Copy
/** To another project, parent or folder. */
export const MoveToIcon = FolderInput
/** A connection taken away; both things stay. */
export const DisconnectIcon = Unlink
/** Following an outside address, in a new tab. */
export const OpenLinkIcon = ExternalLink
/** Find's places: the one before, the next. */
export const FindPreviousIcon = ArrowUp
export const FindNextIcon = ArrowDown
/** The icon bar growing to show its names, and shrinking back. */
export const BarExpandIcon = ChevronsRight
export const BarCollapseIcon = ChevronsLeft
/** What went wrong, trying again, and the connection. */
export const AlertIcon = CircleAlert
export const WarnIcon = TriangleAlert
export const RetryIcon = RotateCw
export const OfflineIcon = CloudOff
export const OnlineIcon = CloudCheck
/** Destroying something: red, and only where it destroys. */
export const DeleteIcon = Trash2
/** Bringing back what was deleted. */
export const RestoreIcon = Undo2
/** The theme switch shows the scheme it would switch TO. */
export const LightIcon = SunMoon
export const DarkIcon = Moon
/** The account page's rows. */
export const SignOutIcon = LogOut
export const ShowIcon = Eye
export const HideIcon = EyeOff
export const EmailIcon = Mail
export const TimeZoneIcon = Clock
/** The move to the new layout, and its report. */
export const MovedIcon = History

/** Time on Today: a deadline's flag, a birthday's cake, a call's camera. */
export const FlagIcon = Flag
export const CakeIcon = Cake
/** The people overview's blocks: in touch lately, not for a while, the circles. */
export const InTouchIcon = MessagesSquare
/** What else a day or a week held, in review. */
export const ReviewIcon = History
export const OutOfTouchIcon = UserRoundX
/** How often to be in touch with someone, and who is due. */
export const KeepInTouchIcon = Handshake
/** How long something lasts: a meeting's "45m". */
export const DurationIcon = Timer
/** The time of day something is at. */
export const TimeIcon = Clock
export const CirclesIcon = UsersRound
/** A team of several accounts, and the workspace that is the person's alone. */
export const TeamIcon = UsersRound
export const PrivateIcon = Lock
/** To the settings, from a menu. */
export const ManageIcon = Settings
/** What a team is called, and its colour. */
export const TeamDetailsIcon = Settings2
/** Nobody of the team yet, where a member’s photo would be. */
export const NoPersonIcon = CircleDashed
/** Giving something to oneself. */
export const AssignToMeIcon = UserRoundCheck
export const ResetLinkIcon = KeyRound
export const RemoveMemberIcon = UserRoundMinus
/** How the last exchange with someone went: a message sent, one received. */
/** Who called, on a call. */
export const CALLED_ICON = { sent: PhoneOutgoing, received: PhoneIncoming } as const
export const SentIcon = Send
export const ReceivedIcon = Mailbox
/** A person's profile, section by section: how to reach them, where they are. */
export const ContactIcon = Contact
export const PlacesIcon = MapPin
/** An organisation's kind, beside its name: "Law firm". */
export const TypeIcon = Tag
/** A file attached to a message or a meeting's notes; a page is a link. */
export const FileIcon = FileText
/** What a project is for. */
export const PurposeIcon = Target

/**
 * The workbench: going on to a page, coming back from a web link and
 * finishing what it was for, and the two widgets not built yet.
 */
export const GoOnIcon = ArrowRight
/** A row a place up or down in its list. */
export const MoveUpIcon = ArrowUp
export const MoveDownIcon = ArrowDown
export const ReturnedIcon = ArrowLeft
export const MarkDoneIcon = CircleCheck

/** A meeting or task that repeats: its rule's tag, and its earlier occurrences. */
export const RepeatIcon = Repeat
/** One date of a series called off. */
export const CancelIcon = CalendarOff
/** What a meeting is about, in words. */
export const DescriptionIcon = FileText
/** A series ended, or a repeating task made its last. */
export const StopRepeatIcon = CircleX

/** A way to reach someone: the icon its row's kind button wears. */
export const REACH_ICON = { email: Mail, phone: Phone, url: Globe } as const satisfies Record<
  string,
  IconComponent
>

/** How a message went: its channel, on the form's buttons. */
export const CHANNEL_ICON = {
  email: Mail,
  call: Phone,
  message: MessageSquare,
  in_person: Coffee,
  other: Ellipsis,
} as const satisfies Record<string, IconComponent>

/** A message in a list: a call and a coffee by what they were, the rest by which way they went. */
export const messageIcon = (channel: keyof typeof CHANNEL_ICON, way: 'sent' | 'received') =>
  channel === 'call' || channel === 'in_person'
    ? CHANNEL_ICON[channel]
    : way === 'sent'
      ? SentIcon
      : ReceivedIcon

/** When a reminder comes: "3 days before". */
/** Wrapping up a day, and that day's note. */
export const WrapUpIcon = MoonStar
/** Tasks a day moved on, and one it dropped. */
export const MovedOnIcon = ArrowRight
export const DroppedIcon = CircleMinus
/** Communication's filters and threads. */
export const FilterIcon = ListFilter
export const DirectionIcon = ArrowLeftRight
/** The order a list is in. */
export const SortIcon = ArrowUpDown
export const AwaitingIcon = Hourglass
/** A thread's next message; and "Your turn", when it is mine to write. */
export const ReplyIcon = CornerUpLeft
/** An email address that is no one in CTWS. */
export const AddressIcon = AtSign
export const FoldedIcon = ChevronsUpDown
export const AddToThreadIcon = ListEnd
export const MoveOutIcon = Split
export const AttachmentIcon = Paperclip

export const RemindIcon = Bell
/** The side panel, hidden or shown. */
export const SidePanelIcon = PanelLeftOpen
/** What can be done, in search. */
export const ActionIcon = Zap
/** A task with no day, planned or due. */
export const NoDateIcon = CalendarOff
/** Waiting on another task that is not finished. */
export const LockIcon = Lock
export const JoinIcon = Video
/** Finishing a row, and a plan carried over from a day already gone. */
export const DoneIcon = Check
export const CarriedIcon = CornerDownRight
/** A task to do, not yet started. */
export const ToDoIcon = Circle
/** Reading's imports to come: a barcode to scan, and a link shared in from another app. */

/** In progress: a ring with its right half filled, at an icon's size (not in Lucide). */
export function InProgressIcon({
  size = 16,
  className = '',
}: {
  size?: number
  className?: string
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
      className={className}
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 3a9 9 0 0 1 0 18z" fill="currentColor" stroke="none" />
    </svg>
  )
}

/** A deadline moved later: a calendar with an arrow in it (not in Lucide). */
export function PushedBackIcon({ size = 16, className = '' }: ComponentProps<typeof Circle>) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M8 2v4M16 2v4M3 10h18M8 16h6m-2-2 2 2-2 2" />
      <rect width="18" height="18" x="3" y="4" rx="2" />
    </svg>
  )
}
/** A note shown as its Markdown source. */
export const FileCodeIcon = FileCode

/** The front page's reasons: one person, a server of your own, and the keyboard. */
export const OnePersonIcon = UserRound
export const OwnServerIcon = Server
export const KeyboardIcon = Keyboard

/** The settings' sections, in their order, and what their blocks hold. */
export const SETTINGS_ICON = {
  profile: UserRound,
  account: Lock,
  teams: UsersRound,
  'sign-ins': LogIn,
  preferences: SlidersHorizontal,
  shortcuts: Keyboard,
  data: Database,
  deleted: Trash2,
} as const

/** What the admin sees was done: with a way in to the server, and with a team. */
export const TRACED_ICON = {
  signed_in: LogIn,
  sign_in_refused: ShieldAlert,
  signed_out: LogOut,
  password_changed: KeyRound,
  reset_link_made: Link,
  password_reset: KeyRound,
  team_made: UsersRound,
  team_deleted: Trash2,
  team_restored: Undo2,
  invited: Link,
  invitation_withdrawn: Unlink,
  joined: UserRoundPlus,
  left: UserRoundMinus,
  removed: UserRoundMinus,
} satisfies Record<Traced, IconComponent>
export const PhotoIcon = Image
export const UploadIcon = Upload
export const CameraIcon = Camera
export const InfoIcon = Info
export const PlaceIcon = Globe

/**
 * The repository's mark, as GitHub publishes it for linking to a repository: Lucide no longer
 * carries brand marks.
 */
export function GitHubIcon({ size = 16, ...props }: ComponentProps<'svg'> & { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2c-3.2.7-3.88-1.37-3.88-1.37-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.29 1.19-3.1-.12-.29-.52-1.46.11-3.05 0 0 .97-.31 3.17 1.18a11 11 0 0 1 5.77 0c2.2-1.49 3.17-1.18 3.17-1.18.63 1.59.23 2.76.11 3.05.74.81 1.19 1.84 1.19 3.1 0 4.42-2.7 5.39-5.27 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z" />
    </svg>
  )
}
