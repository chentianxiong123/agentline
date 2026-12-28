/* AgentLine freebuff 线插件服务: 复用 freepi-rpc/service.mjs 的进程池/HTTP/SSE 实现,
 * 只把配置指向 Freebuff fork 的 headless RPC 二进制 (`/root/freebuff-fork/freebuff --rpc`).
 * 服务端口 9404;工具回环由 Freebuff fork 的 /agentline-setup 处理:
 *   模型调用客户端工具 -> POST 网关 /tool-call?s=<sid> -> pi 在客户端执行。
 */
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
process.env.AGENTLINE_RPC_CONFIG ||= path.join(here, 'service.config.json')
await import('../freepi-rpc/service.mjs')
