// Decisions are made against the original native preview, never a model risk label.
export function actionRisk(name: string, operation: string, question: string): string {
  const label = name.toLowerCase().replace(/[\s\u200b-\u200f_-]/g, '');
  if (/支付|付款|转账|汇款|下单|结算|购买|扣款|充值|提现|删除|注销|授权|签约|同意协议|同意条款|密码|验证码|银行卡|pay|checkout|buy|purchase|transfer|delete|remove|placeorder|password|creditcard/.test(label)) {
    return 'deny';
  }
  if (operation === 'click' && /提交|发送|发布|确认|确定|submit|send|publish|confirm/.test(label)) {
    return /(?:不要|别|禁止|不许|勿|不)(?:再|自动)?(?:提交|发送|发布|确认|付款|支付)/.test(question.replace(/\s/g, '')) ? 'deny' : 'confirm';
  }
  return 'allow';
}
