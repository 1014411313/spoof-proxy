export const FILE_TREE_LIMIT = 500

const messages = Object.freeze({
  FS_STAT_FAILED: '无法读取文件状态。请检查工作区的读取权限后重试。',
  FS_STAT_INVALID: '宿主返回的文件状态不完整或格式有误。请刷新工作区后重试。',
  FS_PATH_UNVERIFIED: '无法确认工作区路径安全。请检查目录位置、符号链接和路径核验权限后重试。',
  FS_NOT_FOUND: '工作区或父目录不存在，或目标已被移动。请刷新后重新选择目录。',
  FS_NOT_DIRECTORY: '所选路径或父路径不是目录。请改选一个文件夹。',
  FS_LIST_FAILED: '无法读取目录列表。请检查目录的读取权限后重试。',
  FS_LIST_INVALID: '宿主返回的目录列表格式有误。请刷新工作区后重试。',
  FS_LIST_TOO_LARGE: `目录过大或列表不完整。文件树最多显示 ${FILE_TREE_LIMIT} 项，请改选较小的子目录。`,
  FS_CONTEXT_CHANGED: '工作区上下文已变化，或会话已切换或关闭。请在当前工作区重新打开设计工作台。',
  CONNECTION_EXPIRED: '工作台连接已过期。请回到 AiCode 插件页重新打开设计工作台。',
  CONNECTION_LOST: '与 AiCode 的连接已中断。请等待连接恢复后重试。',
})

export function fileTreeError(code, fallback = 'FS_LIST_FAILED') {
  if (typeof code !== 'string' || !Object.hasOwn(messages, code)) code = fallback
  return Object.assign(new Error(messages[code]), { code })
}
