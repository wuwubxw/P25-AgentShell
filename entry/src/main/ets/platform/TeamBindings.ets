import { ReasonerPort } from './AssistantContracts';

// C exports its native ReasonerPort implementation here. A never infers readiness
// from an endpoint textbox, and never substitutes fixed text for an AI reply.
export const TEAM_REASONER: ReasonerPort | undefined = undefined;
