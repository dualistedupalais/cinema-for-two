import type {
	ChatEvent,
	CloseRoomResult,
	ClosedEvent,
	CommandResult,
	CreateRoomInput,
	CreateRoomResult,
	JoinRoomInput,
	JoinRoomResult,
	LeaveRoomResult,
	ListMyRoomsResult,
	PeekRoomResult,
	PresenceMeta,
	RoomCommand,
	SnapshotResult,
	StateEvent
} from '../protocol/schemas';

/**
 * Connection state surfaced to RoomSession/UI.
 * `reconnecting` covers channel CLOSED/ERROR/TIMED_OUT and browser offline.
 */
export type TransportStatus = 'idle' | 'connecting' | 'online' | 'reconnecting' | 'closed';

export type Unsubscribe = () => void;

/**
 * The only boundary between the pure sync core and Supabase Realtime/RPC.
 * Implementations: SupabaseTransport (production) and FakeTransport (tests).
 */
export interface Transport {
	readonly status: TransportStatus;

	connect(roomId: string): Promise<void>;
	disconnect(): Promise<void>;
	onStatusChange(listener: (status: TransportStatus) => void): Unsubscribe;

	onState(listener: (event: StateEvent) => void): Unsubscribe;
	onClosed(listener: (event: ClosedEvent) => void): Unsubscribe;
	onPresence(listener: (members: Readonly<Record<string, PresenceMeta>>) => void): Unsubscribe;
	onChat(listener: (event: ChatEvent) => void): Unsubscribe;

	trackPresence(meta: PresenceMeta): Promise<void>;
	sendChat(event: ChatEvent): Promise<void>;

	serverTimeMs(): Promise<number>;
	createRoom(input: CreateRoomInput): Promise<CreateRoomResult>;
	joinRoom(input: JoinRoomInput): Promise<JoinRoomResult>;
	getSnapshot(roomId: string): Promise<SnapshotResult>;
	applyCommand(
		roomId: string,
		expectedVersion: number,
		command: RoomCommand
	): Promise<CommandResult>;
	claimHost(roomId: string): Promise<CommandResult>;
	leaveRoom(roomId: string): Promise<LeaveRoomResult>;
	closeRoom(roomId: string): Promise<CloseRoomResult>;
	listMyRooms(): Promise<ListMyRoomsResult>;
	peekRoom(token: string): Promise<PeekRoomResult>;
}
