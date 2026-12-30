import type { FoundHandler } from '../hatchet.explorer';
import type {
  RegisteredFailureHandler,
  RegisteredHandler,
  RegisteredTask,
  RegisteredWorkflow,
} from '../interfaces/registered-task.interface';
import type { WorkflowOptions } from '../interfaces/workflow-options.interface';

/** Tasks and workflows by name. Hatchet lowercases names, so the keys are lowercase. */
export interface HandledContracts {
  tasks: Map<string, RegisteredTask>;
  workflows: Map<string, RegisteredWorkflow>;
  failures: Map<string, RegisteredFailureHandler>;
}

/**
 * Put each task and workflow together from its handlers. Throws for one handled twice.
 */
export function groupHandlers(found: readonly FoundHandler[]): HandledContracts {
  const tasks = new Map<string, RegisteredTask>();
  const workflows = new Map<string, { workflow: WorkflowOptions; steps: Steps }>();
  const owners = new Map<string, string>();
  const failures = failureHandlers(found);

  /** One entry per name: a task, or the steps of one workflow. */
  const claim = (name: string, owner: string) => {
    const previous = owners.get(name.toLowerCase());

    if (previous)
      throw new Error(
        `Duplicate Hatchet task name "${name}": ${previous} and ${owner}. Task names must be unique, whatever their case`,
      );

    owners.set(name.toLowerCase(), owner);
  };

  for (const { role, owner, durable, run } of found) {
    const key = role.contract.name.toLowerCase();

    if (role.kind === 'task') {
      claim(role.contract.name, owner);
      tasks.set(key, {
        task: role.contract,
        owner,
        durable,
        run,
        ...failureOf(failures, key),
      });
    } else if (role.kind === 'step') {
      let entry = workflows.get(key);

      // The same name from another defineWorkflow() is another workflow.
      if (entry?.workflow !== role.contract) {
        claim(role.contract.name, owner);
        entry = { workflow: role.contract, steps: new Map() };
        workflows.set(key, entry);
      }

      const previous = entry.steps.get(role.step);

      if (previous)
        throw new Error(
          `Step "${role.step}" of the Hatchet workflow "${role.contract.name}" has two handlers: ${previous.owner} and ${owner}`,
        );

      entry.steps.set(role.step, { owner, durable, run });
    }
  }

  return {
    tasks,
    workflows: new Map(
      [...workflows].map(([key, entry]) => [key, { ...entry, ...failureOf(failures, key) }]),
    ),
    failures,
  };
}

/**
 * Throws for a workflow with a step nobody handles, and for a failure handler of something not
 * handled here. Only for a worker about to start: a test, or an app that runs no worker, may
 * have some of the handlers.
 */
export function checkComplete({ tasks, workflows, failures }: HandledContracts): void {
  for (const { workflow, steps } of workflows.values()) {
    const missing = Object.keys(workflow.steps).filter((step) => !steps.has(step));

    if (missing.length > 0)
      throw new Error(
        `The Hatchet workflow "${workflow.name}" has no handler for ${missing.map((s) => `"${s}"`).join(', ')}: ` +
          'add a method with @HatchetStep to a provider of this app',
      );
  }

  for (const [name, { owner }] of failures)
    if (!tasks.has(name) && !workflows.has(name))
      throw new Error(
        `@HatchetOnFailure on ${owner} is for "${name}", which has no handler in this app: they run on the same worker`,
      );
}

type Steps = Map<string, RegisteredHandler>;

function failureHandlers(found: readonly FoundHandler[]): Map<string, RegisteredFailureHandler> {
  const failures = new Map<string, RegisteredFailureHandler>();

  for (const { role, owner, durable, run } of found) {
    if (role.kind !== 'failure') continue;

    const key = role.contract.name.toLowerCase();
    const previous = failures.get(key);

    if (previous)
      throw new Error(
        `"${role.contract.name}" has two @HatchetOnFailure handlers: ${previous.owner} and ${owner}`,
      );

    failures.set(key, { owner, durable, run, options: role.options });
  }

  return failures;
}

function failureOf(failures: Map<string, RegisteredFailureHandler>, key: string) {
  const onFailure = failures.get(key);

  return onFailure && { onFailure };
}
