import { fbs } from 'fbtee';
import {
  Copy,
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Radio,
  Send,
  ShieldCheck,
  Users,
  Video,
  VideoOff,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ownTileState } from '../src/call/callView.ts';
import type { PeerMode, PresenceStatus } from '../src/call/protocol.ts';
import { newRoomCode } from '../src/call/roomCode.ts';
import useCall from '../src/call/useCall.ts';
import cx from '../src/lib/cx.tsx';
import { Button } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import CopyText from '../src/ui/CopyText.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Input from '../src/ui/Input.tsx';
import PushControl from '../src/ui/PushControl.tsx';
import QrCode from '../src/ui/QrCode.tsx';
import SafetyNav from '../src/ui/SafetyNav.tsx';
import Section from '../src/ui/Section.tsx';
import type { Props } from './call.server.ts';

const VideoTile = ({
  label,
  mode,
  muted,
  status,
  stream,
}: {
  label: string;
  mode: PeerMode;
  muted?: boolean;
  status: PresenceStatus;
  stream: MediaStream | null;
}) => {
  // A ref callback, not an effect on `stream`: toggling the camera swaps which <video> renders, and the new element
  // must get the stream too or its audio and picture stay silent.
  const attach = (el: HTMLVideoElement | null) => {
    if (el && el.srcObject !== stream) {
      el.srcObject = stream;
    }
  };

  const hasVideo = Boolean(
    stream?.getVideoTracks().some((t) => t.enabled && t.readyState === 'live'),
  );

  return (
    <div className="relative flex aspect-video min-h-48 flex-col items-center justify-center overflow-hidden rounded-box border border-base-300 bg-neutral text-neutral-content shadow-sm transition duration-200 hover:shadow-md motion-reduce:transition-none">
      {stream && hasVideo ? (
        // A live call stream: there is no caption track to give.
        // react-doctor-disable-next-line react-doctor/media-has-caption
        <video
          autoPlay
          className="h-full w-full object-cover"
          muted={muted}
          playsInline
          ref={attach}
        />
      ) : (
        <div className="flex flex-col items-center gap-2 p-4 text-center">
          <span className="flex size-14 items-center justify-center rounded-full bg-primary/20 text-primary-content">
            {mode === 'audio' ? (
              <Radio aria-hidden className="size-7" />
            ) : (
              <Users aria-hidden className="size-7" />
            )}
          </span>
          <p className="text-sm font-medium">{label}</p>
          <p className="text-xs text-neutral-content/70">
            {mode === 'audio'
              ? fbs('Audio only (low bandwidth, saves battery)', 'Call tile: audio-only peer')
              : fbs('Waiting for video…', 'Call tile: video not started yet')}
          </p>
          {stream ? (
            // react-doctor-disable-next-line react-doctor/media-has-caption -- hidden live WebRTC audio-playback element; no caption track exists
            <video autoPlay className="hidden" muted={muted} playsInline ref={attach} />
          ) : null}
        </div>
      )}
      <div className="absolute right-2 bottom-2 left-2 flex items-center justify-between gap-2 rounded-field bg-neutral/80 px-2.5 py-1 text-xs backdrop-blur-sm">
        <span className="truncate font-medium">{label}</span>
        <span className="inline-flex shrink-0 items-center gap-1.5">
          <span
            aria-hidden
            className={cx(
              'status status-sm',
              status === 'online'
                ? 'animate-pulse status-success'
                : status === 'audio-only'
                  ? 'status-info'
                  : 'status-warning',
            )}
          />
          {status === 'online'
            ? fbs('Online', 'Call tile presence: online')
            : status === 'audio-only'
              ? fbs('Audio only', 'Call tile presence: audio only')
              : fbs('Away', 'Call tile presence: away')}
        </span>
      </div>
    </div>
  );
};

type CallState = ReturnType<typeof useCall>;

function JoinCard({ call, turnConfigured }: { call: CallState; turnConfigured: boolean }) {
  const {
    online,
    roomInput,
    setRoomInput,
    displayName,
    setDisplayName,
    callMode,
    setCallMode,
    useRelay,
    setUseRelay,
    error,
    pending,
    startCall,
  } = call;
  return (
    <Card title={<fbt desc="Call: join card heading">Open or join a call room</fbt>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <fieldset className="fieldset min-w-0">
          <legend className="fieldset-legend">
            <fbt desc="Call: room ID field legend">Room ID (letters, numbers, hyphens)</fbt>
          </legend>
          <div className="join w-full">
            <Input
              aria-label={fbs('Room ID', 'Call: room ID input label')}
              autoCapitalize="off"
              className="join-item min-w-0 flex-1 font-mono"
              maxLength={32}
              onChange={(e) => setRoomInput(e.target.value)}
              value={roomInput}
            />
            <Button
              className="join-item shrink-0"
              onClick={() => setRoomInput(newRoomCode())}
              variant="outline"
            >
              <fbt desc="Call: generate a random room ID">Generate</fbt>
            </Button>
          </div>
        </fieldset>
        <fieldset className="fieldset">
          <legend className="fieldset-legend">
            <fbt desc="Call: display name field">Display name</fbt>
          </legend>
          <Input
            aria-label={fbs('Display name', 'Call: display name field')}
            maxLength={40}
            onChange={(e) => setDisplayName(e.target.value)}
            value={displayName}
          />
        </fieldset>
      </div>

      <div className="join w-full join-vertical sm:w-auto sm:join-horizontal">
        <Button
          aria-pressed={callMode === 'video'}
          className="join-item"
          onClick={() => setCallMode('video')}
          variant={callMode === 'video' ? 'default' : 'outline'}
        >
          <Video aria-hidden className="size-4" />
          <fbt desc="Call: video call mode button">Video and audio</fbt>
        </Button>
        <Button
          aria-pressed={callMode === 'audio'}
          className="join-item h-auto min-h-10 py-2 whitespace-normal"
          onClick={() => setCallMode('audio')}
          variant={callMode === 'audio' ? 'default' : 'outline'}
        >
          <Radio aria-hidden className="size-4" />
          <fbt desc="Call: audio-only mode button">Audio only (low bandwidth, for disasters)</fbt>
        </Button>
      </div>

      <label className="flex cursor-pointer items-center gap-2 text-xs text-base-content/80">
        <input
          checked={useRelay}
          className="checkbox checkbox-sm"
          onChange={(e) => setUseRelay(e.target.checked)}
          type="checkbox"
        />
        <span>
          <fbt desc="Call: TURN relay checkbox">
            Use a relay server if a direct connection fails (helps on mobile data and strict Wi-Fi)
          </fbt>
          {turnConfigured ? null : (
            <span className="block text-base-content/60">
              <fbt desc="Call: TURN relay is not set up on this server">
                This server has no relay set up, so only a direct connection is tried.
              </fbt>
            </span>
          )}
        </span>
      </label>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <Button
          className="w-full btn-lg sm:w-auto"
          disabled={pending || !online}
          onClick={startCall}
        >
          <Phone aria-hidden className="size-4" />
          {pending
            ? fbs('Connecting…', 'Call: join button while connecting')
            : fbs('Join the call room', 'Call: join button')}
        </Button>
        <span className="inline-flex items-center gap-1.5 text-xs text-base-content/70">
          {online ? (
            <>
              <Wifi aria-hidden className="size-3.5 text-success" />
              <fbt desc="Call: online status before joining">
                Online (up to 4 people in one P2P call)
              </fbt>
            </>
          ) : (
            <>
              <WifiOff aria-hidden className="size-3.5 text-warning" />
              <fbt desc="Call: offline status before joining">
                You are offline. Start once you have signal again.
              </fbt>
            </>
          )}
        </span>
      </div>
      <ErrorText error={error} />
    </Card>
  );
}

function RoomCard({ call }: { call: CallState }) {
  const {
    online,
    displayName,
    callMode,
    activeRoom,
    iceInfo,
    peers,
    remoteStreams,
    localStream,
    micEnabled,
    camEnabled,
    chatLog,
    chatDraft,
    setChatDraft,
    statusNote,
    connectFailed,
    leaveCall,
    startCall,
    toggleMic,
    toggleCamera,
    sendChat,
  } = call;
  return (
    <Card
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span>
            <fbt desc="Call: active room heading">
              Call room: <fbt:param name="room">{activeRoom}</fbt:param>
            </fbt>
          </span>
          <span className="badge badge-sm badge-success">
            <fbt desc="Call: connected badge with the number of people online">
              Connected · <fbt:param name="count">{peers.length + 1}</fbt:param> online
            </fbt>
          </span>
          {iceInfo ? (
            <span className="badge badge-soft badge-sm">
              {iceInfo.relayEnabled
                ? fbs('Relay server', 'Call relay tier: free relay server')
                : fbs('Free P2P (STUN)', 'Call relay tier: STUN only')}
            </span>
          ) : null}
        </span>
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <VideoTile
          label={fbs([fbs.param('name', displayName), ' (you)'], 'Call: own video tile label')}
          {...ownTileState(camEnabled, callMode)}
          muted
          stream={localStream}
        />
        {peers.map((peer) => (
          <VideoTile
            key={peer.peerId}
            label={peer.name}
            mode={peer.mode}
            status={peer.status}
            stream={remoteStreams[peer.peerId] ?? null}
          />
        ))}
        {peers.length === 0 ? (
          <div className="flex aspect-video min-h-48 flex-col items-center justify-center gap-2 rounded-box border border-dashed border-base-300 bg-base-200/40 p-4 text-center text-sm text-base-content/70">
            <Users aria-hidden className="size-8 opacity-60" />
            <p>
              <fbt desc="Call: waiting for a peer">Waiting for someone to join</fbt>
            </p>
            <p className="text-xs">
              <fbt desc="Call: waiting for a peer hint">
                Share the invite link or QR code on the right.
              </fbt>
            </p>
          </div>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center gap-2 pt-2">
        <Button onClick={toggleMic} size="sm" variant={micEnabled ? 'outline' : 'secondary'}>
          {micEnabled ? (
            <Mic aria-hidden className="size-4" />
          ) : (
            <MicOff aria-hidden className="size-4" />
          )}
          {micEnabled
            ? fbs('Mic on', 'Call: microphone is on')
            : fbs('Mic off', 'Call: microphone is off')}
        </Button>
        <Button
          className="h-auto min-h-8 py-1 text-left whitespace-normal"
          onClick={toggleCamera}
          size="sm"
          variant={camEnabled ? 'outline' : 'secondary'}
        >
          {camEnabled ? (
            <Video aria-hidden className="size-4" />
          ) : (
            <VideoOff aria-hidden className="size-4" />
          )}
          {camEnabled
            ? fbs('Camera on (can switch to audio only)', 'Call: camera is on')
            : fbs('Audio-only mode', 'Call: camera is off')}
        </Button>
        <Button className="btn-error" onClick={leaveCall} size="sm">
          <PhoneOff aria-hidden className="size-4" />
          <fbt desc="Call: end call button">End call</fbt>
        </Button>
      </div>

      {online ? null : (
        <p className="alert alert-soft py-2 text-sm alert-warning" role="status">
          <fbt desc="Call: offline while in a room">
            You are offline. The call may drop; it reconnects only if you leave and join again once
            you have signal.
          </fbt>
        </p>
      )}
      {connectFailed ? (
        <div className="alert items-center alert-soft alert-error" role="alert">
          <span>
            <fbt desc="Call: the connection to the other person could not be made">
              The call did not connect.
            </fbt>
          </span>
          <Button
            onClick={() => {
              leaveCall();
              void startCall();
            }}
            size="sm"
          >
            <fbt desc="Call: leave and join the room again after a failed connection">
              Join again
            </fbt>
          </Button>
        </div>
      ) : null}
      {statusNote ? <p className="text-xs text-base-content/70">{statusNote}</p> : null}

      <div className="mt-2 flex flex-col gap-2 rounded-box border border-base-300 bg-base-200/30 p-3">
        <p className="text-xs font-semibold text-base-content/70">
          <fbt desc="Call: in-room text chat heading">
            Text chat in this room (low-bandwidth backup)
          </fbt>
        </p>
        <div
          aria-label={fbs(
            'Text chat in this room (low-bandwidth backup)',
            'Call: in-room text chat heading',
          )}
          className="flex max-h-40 flex-col gap-1.5 overflow-y-auto text-sm"
          role="log"
        >
          {chatLog.length === 0 ? (
            <p className="text-xs text-base-content/70">
              <fbt desc="Call: empty text chat hint">
                If the audio drops, you can send short text messages here.
              </fbt>
            </p>
          ) : (
            chatLog.map((entry, idx) => (
              <div
                className="flex items-baseline gap-2"
                // The chat log only grows at the end, so an index never moves to another message.
                // react-doctor-disable-next-line react-doctor/no-array-index-as-key
                key={`${entry.from}-${entry.at}-${idx}`}
              >
                <span className="text-xs font-semibold text-primary">{entry.name}:</span>
                <span className="min-w-0 break-words">{entry.text}</span>
              </div>
            ))
          )}
        </div>
        <form className="flex gap-2" onSubmit={sendChat}>
          <Input
            aria-label={fbs('Chat message', 'Call: chat input label')}
            className="flex-1 input-sm"
            enterKeyHint="send"
            maxLength={400}
            onChange={(e) => setChatDraft(e.target.value)}
            placeholder={fbs('Type a message…', 'Call: chat input placeholder')}
            value={chatDraft}
          />
          <Button disabled={!chatDraft.trim()} size="sm" type="submit" variant="soft">
            <Send aria-hidden className="size-3.5" />
            <fbt desc="Call: send chat message button">Send</fbt>
          </Button>
        </form>
      </div>
    </Card>
  );
}

function InviteCard({ shareUrl }: { shareUrl: CallState['shareUrl'] }) {
  return (
    <Card title={<fbt desc="Call: invite card heading">Invite someone</fbt>}>
      <p className="text-xs text-base-content/70">
        <fbt desc="Call: invite explanation">
          Opening the URL with the same room ID starts the call. No account needed.
        </fbt>
      </p>
      {shareUrl ? (
        <>
          <div className="flex justify-center rounded-box bg-white p-3">
            <QrCode
              label={fbs('Call room invite QR', 'Call: invite QR code label')}
              text={shareUrl}
            />
          </div>
          <div className="flex items-center gap-2">
            <Copy aria-hidden className="size-3.5 shrink-0 text-base-content/70" />
            <CopyText
              label={fbs('Call invite link', 'Call: copy field label for the room URL')}
              text={shareUrl}
            />
          </div>
        </>
      ) : null}
    </Card>
  );
}

export default function CallPage({ roomCode, turnConfigured, vapidPublicKey }: Props) {
  const call = useCall({ roomCode });
  const { connected, shareUrl } = call;
  return (
    <Section
      lead={
        <fbt desc="Call: page lead">
          Direct P2P video and voice calls with the browser’s built-in WebRTC. When the signal is
          weak in a disaster, one tap switches to audio only.
        </fbt>
      }
      title={<fbt desc="Call: page heading">P2P video and voice calls</fbt>}
    >
      <SafetyNav />

      <div className="grid gap-6 lg:grid-cols-3 lg:items-start">
        <div className="flex flex-col gap-6 lg:col-span-2">
          {!connected ? (
            <JoinCard call={call} turnConfigured={turnConfigured} />
          ) : (
            <RoomCard call={call} />
          )}
        </div>

        <div className="flex flex-col gap-6">
          <InviteCard shareUrl={shareUrl} />

          <Card
            title={
              <fbt desc="Call: push notification card heading">Push notifications for calls</fbt>
            }
          >
            <PushControl vapidPublicKey={vapidPublicKey} />
          </Card>
          <div className="alert alert-soft text-sm alert-info">
            <ShieldCheck aria-hidden className="size-5 shrink-0" />
            <div className="flex flex-col gap-0.5">
              <span className="font-semibold">
                <fbt desc="Call: free-first notice heading">Free to use</fbt>
              </span>
              <span>
                <fbt desc="Call: free-first notice body">
                  Calls are free. Video is kept light so that it works on a weak connection. When
                  many people are calling at once, calls may be limited.
                </fbt>
              </span>
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}
