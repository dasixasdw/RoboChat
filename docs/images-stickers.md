# 图片消息与个人表情包

## 架构约束

RoboChat 是端到端加密 IM：服务端只保存文件密文，不接触明文像素，也没有文件密钥。
因此图片走现有「会话文件」链路（`POST /api/v1/files` + `kind=image` 消息）：

- 客户端先校验图片格式/文件头/尺寸，再 AES-GCM 加密上传密文；
- 服务端校验客户端声明的 MIME、扩展名、宽高与格式白名单，并做内容寻址缓存；
- 缩略图与点击大图由客户端解密同一份密文后缩放渲染（E2EE 下服务端无法生成缩略图）。

GIF 与静态图片走同一条链路：客户端保留动图直接渲染，`gif` 在格式白名单内，
保存为个人表情包时同样按 `source_file_id` 幂等入库。

## 服务端接口

- `POST /api/v1/files`：上传时携带 `image_format` / `image_width` / `image_height` 即为图片文件；
- `GET /api/v1/files/{id}`：按会话成员权限下载密文（原图与缩略图同源）；
- `POST /api/v1/stickers`：`{source_file_id, source_message_id?}` 保存为当前账号表情包（幂等）；
- `GET /api/v1/stickers`：当前账号表情包列表；
- `DELETE /api/v1/stickers/{id}`：只删除账号绑定，不删除原图/原消息。

## 隔离与幂等

- `stickers` 表唯一约束 `(account_id, source_file_id)`，重复保存返回同一条记录；
- 服务端所有查询都以鉴权得到的 `currentUserId` 为条件，不信任客户端传入的账号 ID；
- 删除表情包仅把记录置为 `deleted`，不改动源图片行与其物理密文。

## 配置

```dotenv
IMAGE_MAX_BYTES=10485760
IMAGE_ALLOWED_FORMATS=jpg,jpeg,png,gif,webp
IMAGE_MAX_DIMENSION=8192
STICKER_MAX_PER_ACCOUNT=200
```
