import { ReasonerPort } from './AssistantContracts';
import { PlannerReasoner } from './PlannerReasoner';

// C is available without a network endpoint for deterministic common tasks.
// A configured ModelGateway endpoint is only used for bounded answer/fallback work.
export const TEAM_REASONER: ReasonerPort | undefined = new PlannerReasoner();
