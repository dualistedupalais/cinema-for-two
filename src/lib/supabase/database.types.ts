export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
	graphql_public: {
		Tables: {
			[_ in never]: never;
		};
		Views: {
			[_ in never]: never;
		};
		Functions: {
			graphql: {
				Args: { extensions?: Json; operationName?: string; query?: string; variables?: Json };
				Returns: Json;
			};
		};
		Enums: {
			[_ in never]: never;
		};
		CompositeTypes: {
			[_ in never]: never;
		};
	};
	public: {
		Tables: {
			room_members: {
				Row: {
					joined_at: string;
					last_seen_at: string;
					nickname: string;
					room_id: string;
					user_id: string;
				};
				ComputedFields: never;
				Insert: {
					joined_at?: string;
					last_seen_at?: string;
					nickname: string;
					room_id: string;
					user_id: string;
				};
				Update: {
					joined_at?: string;
					last_seen_at?: string;
					nickname?: string;
					room_id?: string;
					user_id?: string;
				};
				Relationships: [
					{
						foreignKeyName: 'room_members_room_id_fkey';
						columns: ['room_id'];
						isOneToOne: false;
						referencedRelation: 'rooms';
						referencedColumns: ['id'];
					}
				];
			};
			room_state: {
				Row: {
					anchor_at: string;
					anchor_position: number;
					queue: NonNullable<Json>;
					rate: number;
					room_id: string;
					source: Json | null;
					status: string;
					updated_at: string;
					version: number;
				};
				ComputedFields: never;
				Insert: {
					anchor_at?: string;
					anchor_position?: number;
					queue?: NonNullable<Json>;
					rate?: number;
					room_id: string;
					source?: Json | null;
					status?: string;
					updated_at?: string;
					version?: number;
				};
				Update: {
					anchor_at?: string;
					anchor_position?: number;
					queue?: NonNullable<Json>;
					rate?: number;
					room_id?: string;
					source?: Json | null;
					status?: string;
					updated_at?: string;
					version?: number;
				};
				Relationships: [
					{
						foreignKeyName: 'room_state_room_id_fkey';
						columns: ['room_id'];
						isOneToOne: true;
						referencedRelation: 'rooms';
						referencedColumns: ['id'];
					}
				];
			};
			rooms: {
				Row: {
					created_at: string;
					host_id: string;
					id: string;
					join_token: string;
					last_active_at: string;
					max_participants: number;
				};
				ComputedFields: never;
				Insert: {
					created_at?: string;
					host_id: string;
					id?: string;
					join_token: string;
					last_active_at?: string;
					max_participants?: number;
				};
				Update: {
					created_at?: string;
					host_id?: string;
					id?: string;
					join_token?: string;
					last_active_at?: string;
					max_participants?: number;
				};
				Relationships: [];
			};
		};
		Views: {
			[_ in never]: never;
		};
		Functions: {
			apply_room_command: {
				Args: { command: Json; expectedVersion: number; roomId: string };
				Returns: Json;
			};
			claim_host: { Args: { roomId: string }; Returns: Json };
			close_room: { Args: { roomId: string }; Returns: Json };
			create_room: { Args: { nickname: string }; Returns: Json };
			get_room_snapshot: { Args: { roomId: string }; Returns: Json };
			is_room_member: { Args: { p_room_id: string }; Returns: boolean };
			join_room: { Args: { nickname: string; token: string }; Returns: Json };
			leave_room: { Args: { roomId: string }; Returns: Json };
			list_my_rooms: { Args: Record<PropertyKey, never>; Returns: Json };
			peek_room: { Args: { token: string }; Returns: Json };
			prune_stale: { Args: Record<PropertyKey, never>; Returns: undefined };
			publish_room_state: { Args: { p_room_id: string }; Returns: undefined };
			realtime_topic_room_id: { Args: { p_topic: string }; Returns: string };
			room_failure: { Args: { p_code: string; p_room_id?: string }; Returns: Json };
			room_state_json: { Args: { p_room_id: string }; Returns: Json };
			sanitized_video_source: { Args: { p_source: Json }; Returns: Json };
			server_time_ms: { Args: Record<PropertyKey, never>; Returns: number };
			valid_nickname: { Args: { p_nickname: string }; Returns: string };
			valid_position: { Args: { p_value: Json }; Returns: number };
		};
		Enums: {
			[_ in never]: never;
		};
		CompositeTypes: {
			[_ in never]: never;
		};
	};
};

type DatabaseWithoutInternals = Omit<Database, '__InternalSupabase'>;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, 'public'>];

export type Tables<
	DefaultSchemaTableNameOrOptions extends
		| keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
		| { schema: keyof DatabaseWithoutInternals },
	TableName extends (DefaultSchemaTableNameOrOptions extends {
		schema: keyof DatabaseWithoutInternals;
	}
		? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
				DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])
		: never) = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
	? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'] &
			DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Views'])[TableName] extends {
			Row: infer R;
		}
		? R
		: never
	: DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema['Tables'] & DefaultSchema['Views'])
		? (DefaultSchema['Tables'] & DefaultSchema['Views'])[DefaultSchemaTableNameOrOptions] extends {
				Row: infer R;
			}
			? R
			: never
		: never;

export type TablesInsert<
	DefaultSchemaTableNameOrOptions extends
		keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
	TableName extends (DefaultSchemaTableNameOrOptions extends {
		schema: keyof DatabaseWithoutInternals;
	}
		? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
		: never) = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
	? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
			Insert: infer I;
		}
		? I
		: never
	: DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
		? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
				Insert: infer I;
			}
			? I
			: never
		: never;

export type TablesUpdate<
	DefaultSchemaTableNameOrOptions extends
		keyof DefaultSchema['Tables'] | { schema: keyof DatabaseWithoutInternals },
	TableName extends (DefaultSchemaTableNameOrOptions extends {
		schema: keyof DatabaseWithoutInternals;
	}
		? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables']
		: never) = never
> = DefaultSchemaTableNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
	? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions['schema']]['Tables'][TableName] extends {
			Update: infer U;
		}
		? U
		: never
	: DefaultSchemaTableNameOrOptions extends keyof DefaultSchema['Tables']
		? DefaultSchema['Tables'][DefaultSchemaTableNameOrOptions] extends {
				Update: infer U;
			}
			? U
			: never
		: never;

export type Enums<
	DefaultSchemaEnumNameOrOptions extends
		keyof DefaultSchema['Enums'] | { schema: keyof DatabaseWithoutInternals },
	EnumName extends (DefaultSchemaEnumNameOrOptions extends {
		schema: keyof DatabaseWithoutInternals;
	}
		? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums']
		: never) = never
> = DefaultSchemaEnumNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
	? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions['schema']]['Enums'][EnumName]
	: DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema['Enums']
		? DefaultSchema['Enums'][DefaultSchemaEnumNameOrOptions]
		: never;

export type CompositeTypes<
	PublicCompositeTypeNameOrOptions extends
		keyof DefaultSchema['CompositeTypes'] | { schema: keyof DatabaseWithoutInternals },
	CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
		schema: keyof DatabaseWithoutInternals;
	}
		? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes']
		: never) = never
> = PublicCompositeTypeNameOrOptions extends { schema: keyof DatabaseWithoutInternals }
	? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions['schema']]['CompositeTypes'][CompositeTypeName]
	: PublicCompositeTypeNameOrOptions extends keyof DefaultSchema['CompositeTypes']
		? DefaultSchema['CompositeTypes'][PublicCompositeTypeNameOrOptions]
		: never;

export const Constants = {
	graphql_public: {
		Enums: {}
	},
	public: {
		Enums: {}
	}
} as const;
