/** 业务错误：路由/服务抛出后由全局错误处理转为统一失败信封。 */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
    readonly errors?: string[],
  ) {
    super(message)
    this.name = 'HttpError'
  }
}
