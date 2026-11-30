import { View } from "gpui-kit";
import TaskQueueController from "./controller/queue-controller.js";

export default class TaskQueueHerdr extends View {
  /** @type {TaskQueueController} */
  controller = null;

  /** @param {any} props @param {any} cx */
  init(props, cx) {
    this.controller = new TaskQueueController();
    this.controller.init(props, cx);
  }

  /** @param {any} cx */
  render(cx) {
    return this.controller.render(cx);
  }
}
