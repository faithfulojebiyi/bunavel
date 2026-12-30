import type {
  RegisteredFailureHandler,
  RegisteredTask,
  RegisteredWorkflow,
} from '../interfaces/registered-task.interface';
import type { SdkHatchet } from '../utils/peers';
import { sdkOptions } from '../utils/sdk-options';

/** A task with its handlers, as the SDK registers it. */
export function declareTask(
  client: SdkHatchet,
  { task, durable, run, onFailure }: RegisteredTask,
): object {
  const options = { ...sdkOptions(task, client.config.namespace), fn: run } as never;
  const declaration = durable ? client.durableTask(options) : client.task(options);

  // Only the SDK's workflows have a method for it; a task is registered as a workflow of one.
  if (onFailure) declaration.definition.onFailure = failure(onFailure);

  return declaration;
}

/** A workflow with its handlers, as the SDK registers it. */
export function declareWorkflow(
  client: SdkHatchet,
  { workflow, steps, onFailure }: RegisteredWorkflow,
): object {
  const declaration = client.workflow(sdkOptions(workflow, client.config.namespace) as never);

  for (const [name, { output: _output, durable, parents, ...options }] of Object.entries(
    workflow.steps,
  )) {
    const step = {
      ...options,
      name,
      // The SDK takes the parents' declarations, and reads their names.
      parents: parents?.map((parent) => ({ name: parent })),
      fn: steps.get(name)!.run,
    } as never;

    if (durable) declaration.durableTask(step);
    else declaration.task(step);
  }

  if (onFailure) declaration.definition.onFailure = failure(onFailure);

  return declaration;
}

function failure({ options, run }: RegisteredFailureHandler) {
  return { ...options, fn: run } as never;
}
