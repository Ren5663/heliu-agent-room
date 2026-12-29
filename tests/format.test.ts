import {test} from 'node:test'
import assert from 'node:assert/strict'
import {clock,date,stamp,integer,fileSize,money,moneyColumn} from '../web/format.ts'

test('时间统一使用本地时区、补零日期和 24 小时制，金额保留精度和币种',()=>{
  const when=new Date(2026,0,4,8,5).getTime()
  assert.equal(clock(when),'08:05')
  assert.equal(date(when),'2026-01-04')
  assert.equal(stamp(when),'2026-01-04 08:05')
  assert.equal(integer(1234567),'1,234,567')
  for(const k of ['价格','单价（元）','USD','总金额','Budget','tax amount'])assert(moneyColumn(k))
  for(const k of ['比率','金额说明','成本率','预算差异率','任务编号','完成比例'])assert(!moneyColumn(k))
  assert.equal(money('￥1234.5'),'¥1,234.50')
  assert.equal(money('-USD 12345'),'-USD 12,345.00')
  assert.equal(money('9007199254740993.01234 元'),'9,007,199,254,740,993.01234 元')
  assert.equal(money('3,567.00'),'3,567.00')
  for(const v of ['4.5%','12,34.5','USD 5/次','金额待定','2026-01-01','约 200'])assert.equal(money(v),v)
})

test('不足 1 KiB 的交付物按实际 UTF-8 字节展示，下载和预览统一使用二进制单位',()=>{
  assert.equal(fileSize(0),'0 字节')
  assert.equal(fileSize(new Blob(['合流']).size),'6 字节')
  assert.equal(fileSize(1023),'1,023 字节')
  assert.equal(fileSize(1024),'1.0 KiB')
  assert.equal(fileSize(1536),'1.5 KiB')
  assert.equal(fileSize(1024**2),'1.0 MiB')
  assert.equal(fileSize(1024**3),'1.0 GiB')
})
