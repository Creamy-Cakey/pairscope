import { closeSync, constants, fstatSync, openSync, readSync } from 'node:fs'

export function input(path, label) {
  const fd = openSync(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0))
  try {
    const info = fstatSync(fd)
    if (!info.isFile()) throw Error(label+' 轨需要普通文件。')
    if (info.size > 16*1024*1024) throw Error(label+' 轨文件超过 16 MiB，请提取时间戳列或分段导入。')
    // A growing log must not evade the size bound or yield a truncated last row.
    const buf = Buffer.alloc(info.size+1)
    let pos=0
    while (pos<buf.length) {
      const n = readSync(fd,buf,pos,buf.length-pos,null)
      if (!n) break
      pos+=n
    }
    if (pos!==info.size) throw Error(label+' 轨文件大小在读取时改变，请先保存快照。')
    try { return new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,pos)) }
    catch { throw Error(label+' 轨文件不是有效的 UTF-8 文本。') }
  } finally { closeSync(fd) }
}
