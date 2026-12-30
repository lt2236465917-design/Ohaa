// 本机服务不按 token 收费，服务回传的模型别名也一样。
export const costOf = () => 0;
export const listPrice = () => ({ currency: "CNY", input: 0, output: 0 });
