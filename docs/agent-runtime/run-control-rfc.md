# Agent Harness 运行控制 RFC

| 项目 | 内容 |
| --- | --- |
| 状态 | 提案，待设计评审 |
| 基线 | `main` · `8527426` |
| 设计追踪 | [#1048](https://github.com/yangjingo/WhyJ-Quant/issues/1048) |
| 下游 | [Composer 交互 #1047](https://github.com/yangjingo/WhyJ-Quant/issues/1047) |

用户发起一项研究后，可能在工具执行中修正范围，也可能在 Host 重启后检查已经发生的操作。这两种操作都依赖同一份运行事实。设计将运行控制分成三个边界：研究服务确认用户指向哪次运行，Harness 决定该运行是否仍能接收输入，持久化记录决定恢复时能给用户哪些操作。

## 当前执行链与目标边界

当前共享 Workbench 在运行中保留草稿。终端私有入口根据工具状态选择 Steer 或 Follow-up。WhyJ 的 [Pi 适配层](../../src/agent/src/kernel/loop.ts) 使用现有执行循环。研究服务在检查点中保存运行状态、公开对话和工具活动。重启时，服务把遗留的 running 投影为 interrupted，并保留待核对结果。[运行与消息屏障](./README.md#pi-integration) · [会话连续性](../quant-harness/workbench-sessions.md)

| 层 | 当前职责 | 目标改动 |
| --- | --- | --- |
| Workbench 与 TUI | 渲染会话，调用共享或私有入口 | Workbench 提供显式 Steer、独立 Stop 和恢复卡。TUI 沿用原入口及权限 |
| Host 与研究服务 | 校验入口、持有运行身份、发出快照 | 引入按 run 绑定的 Steer 回执和恢复动作投影 |
| Agent Harness 与 Pi | 持有队列、取消和事件提交，Pi 执行模型及工具循环 | 将 Steer 接收与关闭放在同一个状态边界，报告消费和终态 |
| Journal 与检查点 | Journal 保存上下文历史，检查点保存 Workbench 投影 | 复用现有存储，区分模型上下文记录、操作确认和工具结果 |

```mermaid
sequenceDiagram
    participant C as Composer
    participant H as Host / Research Service
    participant A as Agent Harness / Pi
    participant J as Session journal
    participant M as Model provider
    C->>H: Steer for expected run
    H->>A: Validate run and admit request
    A-->>H: Accepted, pending step
    H-->>C: Pending
    Note over A: Complete the current step and tool batch
    alt Run can accept a next step
        A->>J: Record consumed user input
        A->>M: Dispatch next request in the same run
        A-->>H: Applied at dispatch boundary
        H-->>C: Applied
    else Stop, clarification, failure or end wins
        A-->>H: Not applied
        H-->>C: Keep draft and show outcome
    end
```

## 运行身份与生命周期

- `sessionId` 指向持久会话，`runId` 指向一次研究操作，`requestId` 标识一个来自客户端的意图。一次研究可以经过多个 Pi step 和模型请求。
- 研究服务负责 `starting → running → finishing → terminal` 的运行所有权。Harness 在该运行的队列边界控制 Steer admission。开始与关闭由同一个运行身份绑定，公开的 `running` 只是展示状态。
- 流式事件持续更新 `revision`。Steer 绑定固定的运行身份，并携带幂等请求标识。恢复确认绑定已保存的检查点修订，防止用户在另一个客户端改动后确认旧状态。
- Journal 保留可恢复的上下文和已观察事件。Checkpoint 保留供 Workbench 查询的运行视图。工具的外部副作用仍由相应工具与业务对账负责。
- Stop 作用于整个运行，保留已写入的记录。Steer 只影响同一运行的后续模型请求。恢复 Continue 通过现有检查后，创建关联原运行的新 `runId`。

| 运行阶段 | Steer 接收规则 | 谁推进状态 |
| --- | --- | --- |
| Starting | 等待 Harness 宣告可接收。请求到达时保留草稿，由用户重试 | 研究服务准备固定 run 与资源 |
| Running | 当前 run 的 admission 开放时接收，后续由 Pi 步边界消费 | Harness 接收与消费 |
| Finishing | 关闭 admission。结算尚未消费的输入，同时保留已经写入的记录 | Harness 完成收尾，研究服务等待终态 |
| Terminal | 仅可读回执，以及该终态允许的恢复动作 | 研究服务发布已提交的快照 |

## Steer 契约

```ts
type SteerRequest = {
  workspaceId: string
  sessionId: string
  runId: string
  requestId: string
  text: string
}

type SteerState = 'pending' | 'applied' | 'not_applied'
```

1. **接收。** Host 验证调用入口、目标会话和当前 run。仅允许具备该能力的 Workbench 运行。Harness 在写入队列时再次核对运行状态。相同身份和内容复用回执，标识相同而内容不同则冲突。验证后入队的请求才返回 `pending`。
2. **消费。** 第一阶段使用 Pi 的现有工具批次边界。当前模型调用输出以及已经开始的工具按原语义收尾。下一步开始前，Harness 把已接收的修改作为用户输入写入 journal。若取消、明确结束或澄清先取得执行权，则结算尚未消费的输入。
3. **应用。** `applied` 的依据是一次实际发起的模型请求包含该输入。队列移除、journal 写入或界面显示气泡分别有自己的含义。Provider 随后失败也不改变已发起请求的事实。
4. **收尾与重连。** 接收、消费、关闭需要在同一运行上互斥。相同 Host 内可通过快照或按请求查询恢复结果，终态回执保留到当前会话的有界最近运行记录。断线且未取得可信结果时，保留原草稿，展示未确认。仅当 Host 能证明原请求未被应用时，显示 `not_applied` 及原因。
5. **进程重启。** 一期的排队与回执状态属于原 Host 实例。重启只读取已有 journal 和 checkpoint。单独看到已写入的用户消息时，仍可能缺少模型请求证据。把它留在历史中，并提示用户核对。未持久化的待处理输入从客户端草稿恢复，由用户明确决定下一次动作。

待评审的工程约束：Runtime 必须能在发起模型请求处关联已包含的 steer ID。若 Pi 适配层拿不到该证据，先提供准确的 Pending/未确认状态，随后独立补充 Applied 回执。是否提供抢占当前模型流的「立即打断」属于第二阶段决策，需要单独验证工具收尾与请求结算。

接收回执与运行完成事件通过相同的 run 身份关联。消费者需要按 Host 实例、会话、run 和修订过滤旧快照。公开状态只携带本次研究动作所需的数据，沿用现有内容过滤与能力边界。通用 Harness 保留可复用的输入接收与执行事件。工具副作用分类、续跑策略和产品文案由共享研究服务及 Workbench 负责。已有运行的资源、模型、权限快照继续保持原约束。

## 恢复 Notice 契约

```mermaid
sequenceDiagram
    participant S as Workbench checkpoint
    participant H as Host / recovery policy
    participant C as Composer
    S-->>H: Saved state, run identity and tool records
    H-->>C: Recovery reason, allowed actions, revision
    C->>H: Acknowledge expected run and revision
    H->>S: Persist acknowledgement in the next revision
    H-->>C: Updated snapshot unlocks the draft
    opt User explicitly chooses Continue
        C->>H: Continue expected prior run
        H->>H: Recheck journal, activity, effects and ownership
        H-->>C: Linked new run or explicit refusal
    end
```

- **投影。** 使用已有 `recovery.runId`、`acknowledgementRequired` 和 `unconfirmedTools`，按需增加面向 UI 的可选原因和动作字段。区分已知有多少工具待核对与执行记录不完整。旧检查点读取时保守推导，首期保留原格式。
- **确认。** 复用 `acknowledgeInterruption({ workspaceId, sessionId, runId, expectedRevision })`。校验运行归属、修订和进行中的写入，先提交检查点再发布。确认只解除现有提问门槛，外部工具结果仍保持原始状态。若保存失败或修订冲突，Composer 保持草稿与发送限制。若成功响应丢失，客户端通过重读确认当前门槛。
- **继续。** 恢复投影仅说明是否可尝试，运行接收时仍使用现有 `continue` 检查。原 journal 缺失、历史有歧义、工具结果未知或工具可能有副作用时，仍由服务拒绝。安全检查通过才创建新运行并保留上一运行身份。
- **交互。** Composer 在提交确认时显示 pending，收到已保存快照后关闭确认卡并恢复焦点。稍后核对只改变界面可见性。需澄清时先完成要求的恢复核对，再按同一会话的澄清契约提交问题。

恢复投影可包含 `reason`（例如中断、工具结果未知或记录不完整）、`unconfirmedTools`、`acknowledgementRequired` 和可用动作。动作列表由当前检查点推导，客户端不能用缓存的列表绕过服务器的最终校验。

## 分期与评审决策

| 阶段 | 主要交付 | 验收 |
| --- | --- | --- |
| 0. 基线证据 | 固定 Pi 版本与当前 Host 生命周期，记录跑一次受控研究的事件顺序 | 能关联每个 run、模型请求、工具批次和最终 checkpoint |
| 1. Harness 运行控制 | 以 Agent Runtime 单独交付带运行归属的接收/关闭和回执接口 | 双提交与收尾竞态只产生一个结果。受控 provider 在同一 run 恰好观察一次修改。终端原队列回归通过 |
| 2. 服务端恢复投影 | 以共享研究服务单独交付可选动作、原因和确认后的快照 | 重启、旧记录、保存失败和并发确认均保持现有恢复门槛。确认产生零次模型调用和工具调用 |
| 3. Composer 接入 | [#1047](https://github.com/yangjingo/WhyJ-Quant/issues/1047) 使用两个已验收的接口 | 在 Chromium 与 Windows Desktop 验证两种语言、窄屏、切换会话、焦点、草稿和待确认操作 |
| 4. 可选的提前干预 | 在确有等待痛点时评估更早的插入边界 | 首先测量 Steer 接收至生效的等待。设计需要证明未派发工具的结算，以及在途工具的副作用边界 |

评审确认三项决策后再进入实现：一期使用现有 Pi 步边界，回执在原 Host 生命周期内可查，恢复确认与重新执行继续使用不同的权限和提交路径。协议新增字段按能力协商。撤回界面能力可恢复原交互，已有 journal 与 checkpoint 继续按原语义读取。

### 可复现的竞态

| 场景 | 需要保留的证据 |
| --- | --- |
| Steer 在最后一次队列读取之后到达 | 请求获得明确拒绝或通过同一 run 的下一步消费。没有遗留 Pending，也没有自动新建研究 |
| 接收 Steer 后发生 Stop、澄清或资源失效 | 记录谁先取得执行权、有无发出下一次模型请求、草稿能否恢复。临界区外的旧回调不能改变新的运行 |
| 输入写入 journal 后、模型请求发出前失败 | 清楚区分已经保存的历史与未获得的调用证据。重启不重发请求 |
| 两个客户端确认同一修订，或写入成功后回执丢失 | 后续客户端读到最新修订。确认路径不会启动任何模型和工具调用 |
| 工具已开始但缺少结果，或原 journal 无法读取 | Notice 保留未知或不完整状态。确认输入限制与 Continue 的资格独立检查 |

一期观察接收至应用耗时、未应用原因和重复请求去重。以受控 provider 的请求记录与保存的 checkpoint 修订作为验收证据。日志只记录关联标识、状态和耗时，正文、工具参数与凭据留在现有私有存储。

## 参考

- DSH 的本地基线 `b150a55` 将 next-step 和 next-turn 分流，审批卡由服务端已决事件退出。这里复用的是分流和确认反馈思路。
- Codex 使用 `expectedTurnId` 拒绝陈旧 Steer，并把审批请求结算与工具完成分开。见 [Codex Steer](https://learn.chatgpt.com/docs/app-server#steer-an-active-turn) 与 [Codex Approvals](https://learn.chatgpt.com/docs/app-server#approvals)。
- 现有实现的执行和持久化边界见 [共享研究服务](./services.md) 与 [存储策略](./storage.md)。
