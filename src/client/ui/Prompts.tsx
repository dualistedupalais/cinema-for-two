import type { JSX } from 'preact/jsx-runtime';
import type { SeatId } from '../../shared/protocol';
import { strings } from './strings';

export interface ProposalPrompt {
  by: SeatId;
  pos: number;
}

export interface ResumePrompt {
  pos: number;
}

export interface PromptsProps {
  proposal: ProposalPrompt | null;
  resume: ResumePrompt | null;
  onProposal: (accept: boolean) => void;
  onResume: (useSaved: boolean) => void;
  format: (sec: number) => string;
}

export function Prompts(props: PromptsProps): JSX.Element | null {
  if (!props.proposal && !props.resume) return null;

  return (
    <div class="prompts" role="status" aria-live="polite">
      {props.proposal && (
        <section
          class={`prompt-plate ${props.proposal.by === 'A' ? 'chat-by-a' : 'chat-by-b'}`}
        >
          <p class="prompt-text">{strings.proposalAsk(props.format(props.proposal.pos))}</p>
          <div class="prompt-actions">
            <button class="primary" type="button" onClick={() => props.onProposal(true)}>
              {strings.proposalYes}
            </button>
            <button class="ghost" type="button" onClick={() => props.onProposal(false)}>
              {strings.proposalNo}
            </button>
          </div>
        </section>
      )}
      {props.resume && (
        <section class="prompt-plate">
          <p class="prompt-text">{strings.resumeAsk(props.format(props.resume.pos))}</p>
          <div class="prompt-actions">
            <button class="primary" type="button" onClick={() => props.onResume(true)}>
              {strings.resumeContinue}
            </button>
            <button class="ghost" type="button" onClick={() => props.onResume(false)}>
              {strings.resumeRestart}
            </button>
          </div>
        </section>
      )}
    </div>
  );
}
