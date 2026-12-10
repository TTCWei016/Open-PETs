/**
 * ============================================================================
 * 檔案名稱 (File): ForcePasswordChange.tsx
 * 模組功能 (Description): 首次登入強制變更密碼畫面。
 *   管理員建立帳號或重設密碼後，該帳號登入時後端回 must_change_password = true，
 *   變更密碼前其餘端點一律回 403（ERR_PASSWORD_CHANGE_REQUIRED）；本畫面由 App.tsx 的 RequireAuth
 *   在 useAuthStore.mustChangePassword 為真時顯示，取代所有功能頁面。
 *   規格見 docs/requirements/force-password-change.md。
 * ============================================================================
 */

import React, { useState } from 'react';
import { Card, Form, Input, Button, Alert, Space, Typography, App as AntdApp } from 'antd';
import { LockOutlined, LogoutOutlined } from '@ant-design/icons';
import { useTranslation } from 'react-i18next';

import { useAuthStore } from '../../store/useAuthStore';
import { changeOwnPassword, toMemberApiError } from '../../api/authApi';
import { getPasswordMinLength } from '../../utils/systemSettingsSync';

const { Title, Text } = Typography;

/** 與後端、個人設定同一規則：大小寫字母、數字、特殊符號各至少一個（任何非英數字皆算符號） */
const PASSWORD_COMPLEXITY_PATTERN = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z\d]).+$/;

interface ForcePasswordChangeFormValues
{
	oldPassword?: string;
	newPassword?: string;
	confirmPassword?: string;
}

export default function ForcePasswordChange(): React.ReactElement
{
	const { t: translate } = useTranslation();
	const { message: messageApi } = AntdApp.useApp();
	const [passwordFormInstance] = Form.useForm<ForcePasswordChangeFormValues>();
	const [isSubmitting, setIsSubmitting] = useState<boolean>(false);

	const currentUserName = useAuthStore((state) => state.user?.name ?? '');
	const completePasswordChangeAction = useAuthStore((state) => state.completePasswordChange);
	const logoutAction = useAuthStore((state) => state.logout);

	const handleSubmit = async (formValues: ForcePasswordChangeFormValues): Promise<void> =>
	{
		const oldPasswordValue = formValues.oldPassword || '';
		const newPasswordValue = formValues.newPassword || '';
		setIsSubmitting(true);
		try
		{
			await changeOwnPassword(oldPasswordValue, newPasswordValue);
		}
		catch (changeErrorValue)
		{
			const memberErrorObj = toMemberApiError(changeErrorValue);
			if (memberErrorObj.status === 401 && memberErrorObj.errorCode === 'ERR_UNAUTHORIZED')
			{
				// 與登入、個人設定一致：後端對「目前密碼錯誤」回 401 同一句話
				passwordFormInstance.setFields([{ name: 'oldPassword', errors: [translate('profile.wrong_current_password', '目前密碼不正確')] }]);
			}
			else
			{
				messageApi.error(memberErrorObj.message);
			}
			return;
		}
		finally
		{
			setIsSubmitting(false);
		}

		messageApi.success(translate('profile.password_changed', '密碼已成功變更！請妥善保管新密碼。'));
		completePasswordChangeAction();
	};

	return (
		<div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px' }}>
			<Card
				style={{ width: '100%', maxWidth: '30em' }}
				title={
					<Space>
						<LockOutlined />
						<span>{translate('force_pwd.title', '請先變更密碼')}</span>
					</Space>
				}
			>
				<Alert
					type="warning"
					showIcon
					style={{ marginBottom: 16 }}
					title={translate('force_pwd.notice', '首次登入或密碼經管理員重設，須先變更密碼才能使用系統。')}
					description={translate('force_pwd.notice_detail', '請輸入管理員提供的目前密碼，並設定只有您知道的新密碼；新密碼不得與目前密碼相同。')}
				/>
				{currentUserName && (
					<Title level={5} style={{ marginTop: 0 }}>
						<Text type="secondary">{translate('force_pwd.account', '帳號')}：</Text>{currentUserName}
					</Title>
				)}
				<Form<ForcePasswordChangeFormValues>
					form={passwordFormInstance}
					layout="vertical"
					onFinish={handleSubmit}
					autoComplete="off"
				>
					<Form.Item
						name="oldPassword"
						label={translate('profile.old_password', '目前密碼')}
						rules={[{ required: true, message: translate('profile.require_old_password', '請輸入目前密碼') }]}
					>
						<Input.Password size="large" autoComplete="current-password" />
					</Form.Item>

					<Form.Item
						name="newPassword"
						label={translate('profile.new_password', '新密碼')}
						dependencies={['oldPassword']}
						hasFeedback
						rules={[
							{ required: true, message: translate('profile.require_new_password', '請輸入新密碼') },
							{ min: getPasswordMinLength(), message: translate('profile.password_min_length', '密碼長度至少需要 {{min}} 個字元', { min: getPasswordMinLength() }) },
							{ pattern: PASSWORD_COMPLEXITY_PATTERN, message: translate('profile.password_complexity', '密碼強度不足：需包含大小寫字母、數字及特殊符號 (如 @$!%*?&#)') },
							({ getFieldValue }) => ({
								validator(_, newPasswordInputValue)
								{
									if (newPasswordInputValue && getFieldValue('oldPassword') === newPasswordInputValue)
									{
										return Promise.reject(new Error(translate('profile.password_same_as_old', '新密碼不能與目前密碼相同！')));
									}
									return Promise.resolve();
								},
							}),
						]}
					>
						<Input.Password
							size="large"
							autoComplete="new-password"
							placeholder={translate('profile.ph_new_password', '至少 {{min}} 個字元', { min: getPasswordMinLength() })}
						/>
					</Form.Item>

					<Form.Item
						name="confirmPassword"
						label={translate('profile.confirm_password', '確認新密碼')}
						dependencies={['newPassword']}
						hasFeedback
						rules={[
							{ required: true, message: translate('profile.require_confirm_password', '請再次輸入新密碼') },
							({ getFieldValue }) => ({
								validator(_, confirmInputValue)
								{
									if (!confirmInputValue || getFieldValue('newPassword') === confirmInputValue) return Promise.resolve();
									return Promise.reject(new Error(translate('profile.password_mismatch', '兩次輸入的密碼不一致！')));
								},
							}),
						]}
					>
						<Input.Password size="large" autoComplete="new-password" />
					</Form.Item>

					<Space style={{ width: '100%', justifyContent: 'space-between' }}>
						<Button icon={<LogoutOutlined />} onClick={() => logoutAction('manual')} disabled={isSubmitting}>
							{translate('force_pwd.logout', '登出')}
						</Button>
						<Button type="primary" htmlType="submit" size="large" loading={isSubmitting}>
							{translate('force_pwd.submit', '變更密碼並繼續')}
						</Button>
					</Space>
				</Form>
			</Card>
		</div>
	);
}
