/**
 * 轻量 SemVer 版本号比较纯函数（FEAT-33）
 * 支持 v 前缀与预发布标签（如 v1.3.0-beta.1 < 1.3.0 < 1.4.0）。
 */

export interface ParsedSemver {
  major: number
  minor: number
  patch: number
  prerelease: string
}

export function parseSemver(version: string): ParsedSemver | null {
  const cleaned = String(version || '').trim().replace(/^v/i, '')
  const m = cleaned.match(/^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/)
  if (!m) return null
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    prerelease: m[4] || '',
  }
}

/**
 * 比较两个语义版本号：a > b 返回 1，a < b 返回 -1，相等返回 0。
 */
export function compareSemver(a: string, b: string): -1 | 0 | 1 {
  const pa = parseSemver(a)
  const pb = parseSemver(b)
  if (!pa || !pb) return 0
  if (pa.major !== pb.major) return pa.major > pb.major ? 1 : -1
  if (pa.minor !== pb.minor) return pa.minor > pb.minor ? 1 : -1
  if (pa.patch !== pb.patch) return pa.patch > pb.patch ? 1 : -1
  if (pa.prerelease === pb.prerelease) return 0
  // 正式版 > 预发布版
  if (!pa.prerelease && pb.prerelease) return 1
  if (pa.prerelease && !pb.prerelease) return -1
  return pa.prerelease > pb.prerelease ? 1 : -1
}

/** 判断远程版本是否比当前版本更新 */
export function isNewerVersion(latest: string, current: string): boolean {
  return compareSemver(latest, current) === 1
}
